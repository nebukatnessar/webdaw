import { IrNode, NamEngine } from 'neural-amp-modeler-wasm';
import type { NamModelInfo, NamNode } from 'neural-amp-modeler-wasm';
import type { NamSettings } from '../types/daw';

const DEFAULT_NAM_SETTINGS: NamSettings = {
  enabled: false,
  inputGainDb: 0,
  outputGainDb: 0,
  normalize: true,
  irEnabled: true,
  irMix: 1,
};

const NAM_ASSETS_PATH = 'nam/';
const NAM_MODELS_PATH = `${NAM_ASSETS_PATH}models/`;

export interface BundledNamModel {
  id: string;
  name: string;
  file: string;
  includesCab: boolean;
}

export const BUNDLED_NAM_MODELS: readonly BundledNamModel[] = [
  { id: 'builtin:american-clean', name: 'American Clean', file: 'american-clean.nam', includesCab: true },
  { id: 'builtin:ac-crunch', name: 'AC Crunch', file: 'ac-crunch.nam', includesCab: true },
  { id: 'builtin:british-2203', name: 'British 2203', file: 'british-2203.nam', includesCab: true },
  { id: 'builtin:modern-metal', name: 'Modern Metal', file: 'modern-metal.nam', includesCab: true },
  { id: 'builtin:bass', name: 'Bass', file: 'bass.nam', includesCab: true },
] as const;

export function getBundledNamModel(modelId?: string): BundledNamModel | undefined {
  if (!modelId) return undefined;
  return BUNDLED_NAM_MODELS.find((m) => m.id === modelId);
}

export function isBundledNamModelId(modelId?: string): boolean {
  return getBundledNamModel(modelId) !== undefined;
}

// Durable IndexedDB cache so loaded custom .nam models and cabinet IRs survive
// page reloads without bloating Zustand undo history or localStorage.
const DB_NAME = 'webdaw-nam-cache';
const DB_VERSION = 1;
const MODELS_STORE = 'models';
const IRS_STORE = 'irs';

const modelJsonCache = new Map<string, string>();
const bundledModelLoads = new Map<string, Promise<string>>();
const irBytesCache = new Map<string, ArrayBuffer>();
const irBufferCache = new Map<string, AudioBuffer>();

export interface NamStatus {
  state: 'idle' | 'loading' | 'ready' | 'error';
  error?: string;
  modelInfo?: NamModelInfo | null;
}

const namStatuses = new Map<string, NamStatus>();
const statusListeners = new Set<(nodeKey: string, status: NamStatus) => void>();

function setNamStatus(nodeKey: string, status: NamStatus): void {
  namStatuses.set(nodeKey, status);
  for (const listener of statusListeners) {
    listener(nodeKey, status);
  }
}

export function getNamStatus(nodeKey: string): NamStatus {
  return namStatuses.get(nodeKey) ?? { state: 'idle' };
}

export function subscribeNamStatus(
  listener: (nodeKey: string, status: NamStatus) => void,
): () => void {
  statusListeners.add(listener);
  return () => {
    statusListeners.delete(listener);
  };
}

function dbToLinear(db: number): number {
  return 10 ** (db / 20);
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(MODELS_STORE)) {
        db.createObjectStore(MODELS_STORE);
      }
      if (!db.objectStoreNames.contains(IRS_STORE)) {
        db.createObjectStore(IRS_STORE);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () =>
      reject(new Error(`IndexedDB open("${DB_NAME}") blocked by another connection`));
  });
}

async function idbPut(storeName: string, key: string, value: string | ArrayBuffer): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite');
      tx.objectStore(storeName).put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch (e) {
    console.warn(`Failed to cache NAM asset ${key} in ${storeName}:`, e);
  }
}

async function idbGet<T>(storeName: string, key: string): Promise<T | null> {
  try {
    const db = await openDb();
    const result = await new Promise<T | undefined>((resolve, reject) => {
      const tx = db.transaction(storeName, 'readonly');
      const req = tx.objectStore(storeName).get(key);
      req.onsuccess = () => resolve(req.result as T | undefined);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return result ?? null;
  } catch (e) {
    console.warn(`Failed to read NAM asset ${key} from ${storeName}:`, e);
    return null;
  }
}

/**
 * Validates that a .nam file parses as a JSON object containing model weights
 * (either top-level `weights` or v0.7+ `SlimmableContainer` submodel weights)
 * and architecture metadata before saving it into the cache.
 */
export function validateNamModelJson(json: string): void {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    throw new Error('Invalid .nam file: not valid JSON.');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Invalid .nam file: expected a JSON object.');
  }
  const obj = parsed as Record<string, unknown>;
  if (typeof obj.architecture !== 'string' || !obj.architecture) {
    throw new Error('Invalid .nam file: missing "architecture" or "weights".');
  }
  if (Array.isArray(obj.weights)) {
    return;
  }
  // v0.7+ SlimmableContainer models store weights on each submodel instead of top-level.
  const config = obj.config as Record<string, unknown> | undefined;
  const submodels = config?.submodels;
  if (
    Array.isArray(submodels) &&
    submodels.length > 0 &&
    submodels.every((entry) => {
      const sub = (entry as Record<string, unknown> | null)?.model as Record<string, unknown> | undefined;
      return !!sub && Array.isArray(sub.weights);
    })
  ) {
    return;
  }
  throw new Error('Invalid .nam file: missing "architecture" or "weights".');
}

export async function storeNamModel(
  fileName: string,
  json: string,
): Promise<{ id: string; name: string }> {
  validateNamModelJson(json);
  const id = `nam-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const name = fileName.replace(/\.nam$/i, '') || fileName;
  modelJsonCache.set(id, json);
  await idbPut(MODELS_STORE, id, json);
  return { id, name };
}

async function fetchBundledNamModelJson(bundled: BundledNamModel): Promise<string> {
  const inFlight = bundledModelLoads.get(bundled.id);
  if (inFlight) return inFlight;

  const url = `${import.meta.env.BASE_URL}${NAM_MODELS_PATH}${bundled.file}`;
  const loadPromise = fetch(url)
    .then(async (response) => {
      if (!response.ok) {
        throw new Error(`Failed to fetch bundled NAM model "${bundled.name}" (${response.status}).`);
      }
      const json = await response.text();
      validateNamModelJson(json);
      modelJsonCache.set(bundled.id, json);
      return json;
    })
    .finally(() => {
      bundledModelLoads.delete(bundled.id);
    });

  bundledModelLoads.set(bundled.id, loadPromise);
  return loadPromise;
}

export async function getNamModelJson(modelId: string): Promise<string | null> {
  const cached = modelJsonCache.get(modelId);
  if (cached) return cached;

  const bundled = getBundledNamModel(modelId);
  if (bundled) {
    return fetchBundledNamModelJson(bundled);
  }

  const stored = await idbGet<string>(MODELS_STORE, modelId);
  if (stored) modelJsonCache.set(modelId, stored);
  return stored;
}

export async function storeNamIr(
  ctx: BaseAudioContext,
  fileName: string,
  bytes: ArrayBuffer,
): Promise<{ id: string; name: string }> {
  // Decode a copy because decodeAudioData detaches its input ArrayBuffer.
  const buffer = await ctx.decodeAudioData(bytes.slice(0));
  const id = `ir-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const name = fileName.replace(/\.[^.]+$/, '') || fileName;
  irBytesCache.set(id, bytes.slice(0));
  irBufferCache.set(id, buffer);
  await idbPut(IRS_STORE, id, bytes.slice(0));
  return { id, name };
}

export async function getNamIrBuffer(
  ctx: BaseAudioContext,
  irId: string,
): Promise<AudioBuffer | null> {
  const cached = irBufferCache.get(irId);
  if (cached) return cached;
  let bytes = irBytesCache.get(irId) ?? null;
  if (!bytes) {
    bytes = await idbGet<ArrayBuffer>(IRS_STORE, irId);
    if (bytes) irBytesCache.set(irId, bytes);
  }
  if (!bytes) return null;
  const buffer = await ctx.decodeAudioData(bytes.slice(0));
  irBufferCache.set(irId, buffer);
  return buffer;
}

export interface NamChain {
  nodeKey: string;
  input: GainNode;
  output: GainNode;
  namNode: NamNode | null;
  irNode: IrNode | null;
  attaching: boolean;
  disposed: boolean;
  settings: NamSettings;
  loadedModelId?: string;
  loadedNormalize?: boolean;
  loadedIrId?: string;
  loadedIrEnabled?: boolean;
  modelLoadGen: number;
  irLoadGen: number;
}

const namChains = new Map<string, NamChain>();

function attachEngine(ctx: BaseAudioContext): Promise<NamEngine> {
  return NamEngine.attach(ctx, {
    assetBaseUrl: `${import.meta.env.BASE_URL}${NAM_ASSETS_PATH}`,
  });
}

function applyGainParams(chain: NamChain): void {
  if (!chain.namNode) return;
  chain.namNode.inputGain.value = dbToLinear(chain.settings.inputGainDb);
  chain.namNode.outputGain.value = dbToLinear(chain.settings.outputGainDb);
}

async function syncModel(chain: NamChain): Promise<void> {
  const namNode = chain.namNode;
  if (!namNode || chain.disposed) return;

  const { modelId, normalize } = chain.settings;

  if (chain.loadedNormalize !== normalize) {
    chain.loadedNormalize = normalize;
    try {
      await namNode.setNormalize(normalize);
    } catch (e) {
      console.warn('Failed to set NAM normalize flag:', e);
    }
  }

  if (chain.loadedModelId === modelId) return;

  const gen = ++chain.modelLoadGen;
  chain.loadedModelId = modelId;

  if (!modelId) {
    try {
      await namNode.unloadModel();
      if (!chain.disposed && gen === chain.modelLoadGen) {
        setNamStatus(chain.nodeKey, { state: 'idle', modelInfo: null });
      }
    } catch (e) {
      console.warn('Failed to unload NAM model:', e);
    }
    return;
  }

  setNamStatus(chain.nodeKey, { state: 'loading' });
  try {
    const json = await getNamModelJson(modelId);
    if (chain.disposed || gen !== chain.modelLoadGen) return;
    if (!json) {
      throw new Error('Cached NAM model data not found. Please reload the .nam file.');
    }
    const modelInfo = await namNode.loadModel(json);
    if (chain.disposed || gen !== chain.modelLoadGen) return;
    setNamStatus(chain.nodeKey, { state: 'ready', modelInfo });
  } catch (e) {
    if (chain.disposed || gen !== chain.modelLoadGen) return;
    chain.loadedModelId = undefined;
    const message = e instanceof Error ? e.message : String(e);
    setNamStatus(chain.nodeKey, { state: 'error', error: message });
  }
}

async function syncIr(ctx: BaseAudioContext, chain: NamChain): Promise<void> {
  const irNode = chain.irNode;
  if (!irNode || chain.disposed) return;

  const { irEnabled, irId, irMix } = chain.settings;
  irNode.setMix(irMix);

  if (chain.loadedIrId === irId && chain.loadedIrEnabled === irEnabled) return;

  const gen = ++chain.irLoadGen;
  chain.loadedIrId = irId;
  chain.loadedIrEnabled = irEnabled;

  if (!irEnabled || !irId) {
    irNode.load(null);
    return;
  }

  try {
    const buffer = await getNamIrBuffer(ctx, irId);
    if (chain.disposed || gen !== chain.irLoadGen) return;
    irNode.load(buffer, { mix: irMix, normalize: true });
  } catch (e) {
    if (chain.disposed || gen !== chain.irLoadGen) return;
    console.warn('Failed to load cabinet IR:', e);
    irNode.load(null);
  }
}

async function attachNamNodes(ctx: BaseAudioContext, chain: NamChain): Promise<void> {
  if (chain.attaching || chain.namNode || chain.disposed) return;
  chain.attaching = true;

  try {
    const engine = await attachEngine(ctx);
    if (chain.disposed) return;

    const namNode = await engine.createNode();
    if (chain.disposed) {
      await namNode.dispose();
      return;
    }

    const irNode = new IrNode(ctx);

    try {
      chain.input.disconnect(chain.output);
    } catch {
      // Passthrough may already be disconnected.
    }

    chain.input.connect(namNode);
    namNode.connect(irNode.input);
    irNode.output.connect(chain.output);

    chain.namNode = namNode;
    chain.irNode = irNode;

    applyGainParams(chain);
    await Promise.all([syncModel(chain), syncIr(ctx, chain)]);
  } catch (e) {
    if (!chain.disposed) {
      const message = e instanceof Error ? e.message : String(e);
      setNamStatus(chain.nodeKey, { state: 'error', error: message });
    }
  } finally {
    chain.attaching = false;
  }
}

function createNamChain(ctx: BaseAudioContext, nodeKey: string, settings: NamSettings): NamChain {
  const input = ctx.createGain();
  const output = ctx.createGain();
  // Passthrough until the WASM worklet initializes asynchronously.
  input.connect(output);

  const chain: NamChain = {
    nodeKey,
    input,
    output,
    namNode: null,
    irNode: null,
    attaching: false,
    disposed: false,
    settings: { ...settings },
    modelLoadGen: 0,
    irLoadGen: 0,
  };

  void attachNamNodes(ctx, chain);
  return chain;
}

export function getOrCreateNamNode(
  ctx: AudioContext,
  trackId: string,
  settings: NamSettings = DEFAULT_NAM_SETTINGS,
): NamChain {
  let chain = namChains.get(trackId);
  if (!chain) {
    chain = createNamChain(ctx, trackId, settings);
    namChains.set(trackId, chain);
  } else {
    updateNamNode(ctx, chain, settings);
  }
  return chain;
}

export function updateNamNode(
  ctx: BaseAudioContext,
  chain: NamChain,
  settings: NamSettings,
): void {
  chain.settings = { ...settings };
  if (!chain.namNode) {
    void attachNamNodes(ctx, chain);
    return;
  }
  applyGainParams(chain);
  void syncModel(chain);
  void syncIr(ctx, chain);
}

/**
 * Builds and fully awaits a NAM chain for OfflineAudioContext export.
 */
export async function createAndConfigureNam(
  ctx: BaseAudioContext,
  settings: NamSettings,
): Promise<NamChain> {
  const input = ctx.createGain();
  const output = ctx.createGain();
  const chain: NamChain = {
    nodeKey: `__export__${Math.random().toString(36).slice(2)}`,
    input,
    output,
    namNode: null,
    irNode: null,
    attaching: false,
    disposed: false,
    settings: { ...settings },
    modelLoadGen: 0,
    irLoadGen: 0,
  };
  await attachNamNodes(ctx, chain);
  return chain;
}

export function getDefaultNamSettings(): NamSettings {
  return { ...DEFAULT_NAM_SETTINGS };
}

export function cleanupNamNode(trackId: string): void {
  const chain = namChains.get(trackId);
  if (!chain) return;
  chain.disposed = true;
  chain.input.disconnect();
  chain.output.disconnect();
  if (chain.irNode) {
    chain.irNode.input.disconnect();
    chain.irNode.output.disconnect();
  }
  if (chain.namNode) {
    void chain.namNode.dispose().catch(() => undefined);
  }
  namChains.delete(trackId);
  namStatuses.delete(trackId);
}

export function cleanupAllNamNodes(): void {
  for (const id of [...namChains.keys()]) {
    cleanupNamNode(id);
  }
}
