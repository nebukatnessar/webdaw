var __defProp = Object.defineProperty;
var __defNormalProp = (obj, key, value) => key in obj ? __defProp(obj, key, { enumerable: true, configurable: true, writable: true, value }) : obj[key] = value;
var __publicField = (obj, key, value) => __defNormalProp(obj, typeof key !== "symbol" ? key + "" : key, value);

// src/wasm/nam-engine.js
async function createNamEngine(moduleArg = {}) {
  var Module = moduleArg;
  var ENVIRONMENT_IS_WEB = !!globalThis.window;
  var ENVIRONMENT_IS_WORKER = !!globalThis.WorkerGlobalScope;
  var ENVIRONMENT_IS_NODE = globalThis.process?.versions?.node && globalThis.process?.type != "renderer";
  if (ENVIRONMENT_IS_NODE) {
    const { createRequire } = await import("node:module");
    var require2 = createRequire(import.meta.url);
  }
  var programArgs = [];
  var thisProgram = "./this.program";
  var quit_ = (status, toThrow) => {
    throw toThrow;
  };
  var _scriptName = import.meta.url;
  var scriptDirectory = "";
  function locateFile(path) {
    if (Module["locateFile"]) {
      return Module["locateFile"](path, scriptDirectory);
    }
    return scriptDirectory + path;
  }
  var readAsync, readBinary;
  if (ENVIRONMENT_IS_NODE) {
    var fs = require2("node:fs");
    if (_scriptName.startsWith("file:")) {
      scriptDirectory = require2("node:path").dirname(require2("node:url").fileURLToPath(_scriptName)) + "/";
    }
    readBinary = (filename) => {
      filename = isFileURI(filename) ? new URL(filename) : filename;
      var ret = fs.readFileSync(filename);
      return ret;
    };
    readAsync = async (filename, binary = true) => {
      filename = isFileURI(filename) ? new URL(filename) : filename;
      var ret = fs.readFileSync(filename, binary ? void 0 : "utf8");
      return ret;
    };
    if (process.argv.length > 1) {
      thisProgram = process.argv[1].replace(/\\/g, "/");
    }
    programArgs = process.argv.slice(2);
    quit_ = (status, toThrow) => {
      process.exitCode = status;
      throw toThrow;
    };
  } else if (ENVIRONMENT_IS_WEB || ENVIRONMENT_IS_WORKER) {
    try {
      scriptDirectory = new URL(".", _scriptName).href;
    } catch {
    }
    {
      if (ENVIRONMENT_IS_WORKER) {
        readBinary = (url) => {
          var xhr = new XMLHttpRequest();
          xhr.open("GET", url, false);
          xhr.responseType = "arraybuffer";
          xhr.send(null);
          return new Uint8Array(xhr.response);
        };
      }
      readAsync = async (url) => {
        var response = await fetch(url, { credentials: "same-origin" });
        if (response.ok) {
          return response.arrayBuffer();
        }
        throw new Error(response.status + " : " + response.url);
      };
    }
  } else {
  }
  var out = console.log.bind(console);
  var err = console.error.bind(console);
  var wasmBinary;
  var ABORT = false;
  var isFileURI = (filename) => filename.startsWith("file://");
  var runtimeInitialized = false;
  function getMemoryBuffer() {
    return wasmMemory.buffer;
  }
  function updateMemoryViews() {
    if (HEAP8?.buffer?.resizable) return;
    var b = getMemoryBuffer();
    HEAP8 = new Int8Array(b);
    Module["HEAPU8"] = HEAPU8 = new Uint8Array(b);
    HEAP32 = new Int32Array(b);
    HEAPU32 = new Uint32Array(b);
    Module["HEAPF32"] = HEAPF32 = new Float32Array(b);
  }
  function preRun() {
  }
  function initRuntime() {
    runtimeInitialized = true;
    wasmExports["j"]();
  }
  function postRun() {
  }
  function abort(what) {
    what = `Aborted(${what})`;
    err(what);
    ABORT = true;
    what += ". Build with -sASSERTIONS for more info.";
    if (runtimeInitialized) {
      ___trap();
    }
    var e = new WebAssembly.RuntimeError(what);
    throw e;
  }
  var wasmBinaryFile;
  function findWasmBinary() {
    if (Module["locateFile"]) {
      return locateFile("nam-engine.wasm");
    }
    return new URL("nam-engine.wasm", import.meta.url).href;
  }
  function getBinarySync(file) {
    if (file == wasmBinaryFile && wasmBinary) {
      return new Uint8Array(wasmBinary);
    }
    if (readBinary) {
      return readBinary(file);
    }
    throw "both async and sync fetching of the wasm failed";
  }
  async function getWasmBinary(binaryFile) {
    if (!wasmBinary) {
      try {
        var response = await readAsync(binaryFile);
        return new Uint8Array(response);
      } catch {
      }
    }
    return getBinarySync(binaryFile);
  }
  async function instantiateArrayBuffer(binaryFile, imports) {
    try {
      var binary = await getWasmBinary(binaryFile);
      var instance = await WebAssembly.instantiate(binary, imports);
      return instance;
    } catch (reason) {
      err(`failed to asynchronously prepare wasm: ${reason}`);
      abort(reason);
    }
  }
  async function instantiateAsync(binary, binaryFile, imports) {
    if (!binary && !ENVIRONMENT_IS_NODE) {
      try {
        var response = fetch(binaryFile, { credentials: "same-origin" });
        var instantiationResult = await WebAssembly.instantiateStreaming(response, imports);
        return instantiationResult;
      } catch (reason) {
        err(`wasm streaming compile failed: ${reason}`);
        err("falling back to ArrayBuffer instantiation");
      }
    }
    return instantiateArrayBuffer(binaryFile, imports);
  }
  function getWasmImports() {
    var imports = { a: wasmImports };
    return imports;
  }
  async function createWasm() {
    function receiveInstance(instance) {
      wasmExports = instance.exports;
      assignWasmExports(wasmExports);
      updateMemoryViews();
      return wasmExports;
    }
    function receiveInstantiationResult(result2) {
      return receiveInstance(result2["instance"]);
    }
    var info = getWasmImports();
    var instantiateWasm = Module["instantiateWasm"];
    if (instantiateWasm) {
      return new Promise((resolve) => {
        instantiateWasm(info, (inst) => resolve(receiveInstance(inst)));
      });
    }
    wasmBinaryFile ?? (wasmBinaryFile = findWasmBinary());
    var result = await instantiateAsync(wasmBinary, wasmBinaryFile, info);
    var exports = receiveInstantiationResult(result);
    return exports;
  }
  class ExitStatus {
    constructor(status) {
      __publicField(this, "name", "ExitStatus");
      this.message = `Program terminated with exit(${status})`;
      this.status = status;
    }
  }
  var HEAP8;
  var __abort_js = () => abort("");
  var stringToUTF8Array = (str, heap, outIdx, maxBytesToWrite) => {
    if (!(maxBytesToWrite > 0)) return 0;
    var startIdx = outIdx;
    var endIdx = outIdx + maxBytesToWrite - 1;
    for (var i = 0; i < str.length; ++i) {
      var u = str.codePointAt(i);
      if (u <= 127) {
        if (outIdx >= endIdx) break;
        heap[outIdx++] = u;
      } else if (u <= 2047) {
        if (outIdx + 1 >= endIdx) break;
        heap[outIdx++] = 192 | u >> 6;
        heap[outIdx++] = 128 | u & 63;
      } else if (u <= 65535) {
        if (outIdx + 2 >= endIdx) break;
        heap[outIdx++] = 224 | u >> 12;
        heap[outIdx++] = 128 | u >> 6 & 63;
        heap[outIdx++] = 128 | u & 63;
      } else {
        if (outIdx + 3 >= endIdx) break;
        heap[outIdx++] = 240 | u >> 18;
        heap[outIdx++] = 128 | u >> 12 & 63;
        heap[outIdx++] = 128 | u >> 6 & 63;
        heap[outIdx++] = 128 | u & 63;
        i++;
      }
    }
    heap[outIdx] = 0;
    return outIdx - startIdx;
  };
  var HEAPU8;
  var stringToUTF8 = (str, outPtr, maxBytesToWrite) => stringToUTF8Array(str, HEAPU8, outPtr, maxBytesToWrite);
  var HEAP32;
  var HEAPU32;
  var getHeapMax = () => 536870912;
  var alignMemory = (size, alignment) => Math.ceil(size / alignment) * alignment;
  var growMemory = (size) => {
    var oldHeapSize = wasmMemory.buffer.byteLength;
    var pages = (size - oldHeapSize + 65535) / 65536 | 0;
    try {
      wasmMemory.grow(pages);
      updateMemoryViews();
      return 1;
    } catch (e) {
    }
  };
  var _emscripten_resize_heap = (requestedSize) => {
    var oldSize = HEAPU8.length;
    requestedSize >>>= 0;
    var maxHeapSize = getHeapMax();
    if (requestedSize > maxHeapSize) {
      return false;
    }
    for (var cutDown = 1; cutDown <= 4; cutDown *= 2) {
      var overGrownHeapSize = oldSize * (1 + 0.2 / cutDown);
      overGrownHeapSize = Math.min(overGrownHeapSize, requestedSize + 100663296);
      var newSize = Math.min(maxHeapSize, alignMemory(Math.max(requestedSize, overGrownHeapSize), 65536));
      var replacement = growMemory(newSize);
      if (replacement) {
        return true;
      }
    }
    return false;
  };
  var ENV = {};
  var getExecutableName = () => thisProgram;
  var getEnvStrings = () => {
    if (!getEnvStrings.strings) {
      var lang = (globalThis.navigator?.language ?? "C").replace("-", "_") + ".UTF-8";
      var env = { USER: "web_user", LOGNAME: "web_user", PATH: "/", PWD: "/", HOME: "/home/web_user", LANG: lang, _: getExecutableName() };
      for (var x in ENV) {
        if (ENV[x] === void 0) delete env[x];
        else env[x] = ENV[x];
      }
      var strings = [];
      for (var x in env) {
        strings.push(`${x}=${env[x]}`);
      }
      getEnvStrings.strings = strings;
    }
    return getEnvStrings.strings;
  };
  var _environ_get = (__environ, environ_buf) => {
    var bufSize = 0;
    var envp = 0;
    for (var string of getEnvStrings()) {
      var ptr = environ_buf + bufSize;
      HEAPU32[__environ + envp >> 2] = ptr;
      bufSize += stringToUTF8(string, ptr, Infinity) + 1;
      envp += 4;
    }
    return 0;
  };
  var lengthBytesUTF8 = (str) => {
    var len = 0;
    for (var i = 0; i < str.length; ++i) {
      var c = str.charCodeAt(i);
      if (c <= 127) {
        len++;
      } else if (c <= 2047) {
        len += 2;
      } else if (c >= 55296 && c <= 57343) {
        len += 4;
        ++i;
      } else {
        len += 3;
      }
    }
    return len;
  };
  var _environ_sizes_get = (penviron_count, penviron_buf_size) => {
    var strings = getEnvStrings();
    HEAPU32[penviron_count >> 2] = strings.length;
    var bufSize = 0;
    for (var string of strings) {
      bufSize += lengthBytesUTF8(string) + 1;
    }
    HEAPU32[penviron_buf_size >> 2] = bufSize;
    return 0;
  };
  var _fd_close = (fd) => 52;
  var _fd_read = (fd, iov, iovcnt, pnum) => 52;
  var INT53_MAX = 9007199254740992;
  var INT53_MIN = -9007199254740992;
  var bigintToI53Checked = (num) => num < INT53_MIN || num > INT53_MAX ? NaN : Number(num);
  function _fd_seek(fd, offset, whence, newOffset) {
    offset = bigintToI53Checked(offset);
    return 70;
  }
  var printCharBuffers = [null, [], []];
  var UTF8Decoder = globalThis.TextDecoder && new TextDecoder();
  var findStringEnd = (heapOrArray, idx, maxBytesToRead, ignoreNul) => {
    var maxIdx = idx + maxBytesToRead;
    if (ignoreNul) return maxIdx;
    while (heapOrArray[idx] && !(idx >= maxIdx)) ++idx;
    return idx;
  };
  var UTF8ArrayToString = (heapOrArray, idx = 0, maxBytesToRead, ignoreNul) => {
    var endPtr = findStringEnd(heapOrArray, idx, maxBytesToRead, ignoreNul);
    if (endPtr - idx > 16 && heapOrArray.buffer && UTF8Decoder) {
      return UTF8Decoder.decode(heapOrArray.subarray(idx, endPtr));
    }
    var str = "";
    while (idx < endPtr) {
      var u0 = heapOrArray[idx++];
      if (!(u0 & 128)) {
        str += String.fromCharCode(u0);
        continue;
      }
      var u1 = heapOrArray[idx++] & 63;
      if ((u0 & 224) == 192) {
        str += String.fromCharCode((u0 & 31) << 6 | u1);
        continue;
      }
      var u2 = heapOrArray[idx++] & 63;
      if ((u0 & 240) == 224) {
        u0 = (u0 & 15) << 12 | u1 << 6 | u2;
      } else {
        u0 = (u0 & 7) << 18 | u1 << 12 | u2 << 6 | heapOrArray[idx++] & 63;
      }
      if (u0 < 65536) {
        str += String.fromCharCode(u0);
      } else {
        var ch = u0 - 65536;
        str += String.fromCharCode(55296 | ch >> 10, 56320 | ch & 1023);
      }
    }
    return str;
  };
  var printChar = (stream, curr) => {
    var buffer = printCharBuffers[stream];
    if (!curr || curr === 10) {
      (stream === 1 ? out : err)(UTF8ArrayToString(buffer));
      buffer.length = 0;
    } else {
      buffer.push(curr);
    }
  };
  var UTF8ToString = (ptr, maxBytesToRead, ignoreNul) => ptr ? UTF8ArrayToString(HEAPU8, ptr, maxBytesToRead, ignoreNul) : "";
  var _fd_write = (fd, iov, iovcnt, pnum) => {
    var num = 0;
    for (var i = 0; i < iovcnt; i++) {
      var ptr = HEAPU32[iov >> 2];
      var len = HEAPU32[iov + 4 >> 2];
      iov += 8;
      for (var j = 0; j < len; j++) {
        printChar(fd, HEAPU8[ptr + j]);
      }
      num += len;
    }
    HEAPU32[pnum >> 2] = num;
    return 0;
  };
  var HEAPF32;
  {
    if (Module["print"]) out = Module["print"];
    if (Module["printErr"]) err = Module["printErr"];
    if (Module["wasmBinary"]) wasmBinary = Module["wasmBinary"];
  }
  Module["UTF8ToString"] = UTF8ToString;
  Module["stringToUTF8"] = stringToUTF8;
  Module["lengthBytesUTF8"] = lengthBytesUTF8;
  var _nam_createInstance, _nam_destroyInstance, _nam_loadModel, _nam_unloadModel, _nam_hasModel, _nam_getBuffer, _nam_process, _nam_isSlimmable, _nam_setSlimmableSize, _nam_getSlimmableBreakpointCount, _nam_getSlimmableBreakpoint, _nam_hasLoudness, _nam_getLoudness, _nam_setNormalize, _nam_hasInputLevel, _nam_getInputLevel, _nam_hasOutputLevel, _nam_getOutputLevel, _nam_getExpectedSampleRate, _nam_getLastError, _nam_getVersion, _free, _malloc, ___trap, memory, __indirect_function_table, wasmMemory;
  function assignWasmExports(wasmExports2) {
    _nam_createInstance = Module["_nam_createInstance"] = wasmExports2["k"];
    _nam_destroyInstance = Module["_nam_destroyInstance"] = wasmExports2["l"];
    _nam_loadModel = Module["_nam_loadModel"] = wasmExports2["m"];
    _nam_unloadModel = Module["_nam_unloadModel"] = wasmExports2["n"];
    _nam_hasModel = Module["_nam_hasModel"] = wasmExports2["o"];
    _nam_getBuffer = Module["_nam_getBuffer"] = wasmExports2["p"];
    _nam_process = Module["_nam_process"] = wasmExports2["q"];
    _nam_isSlimmable = Module["_nam_isSlimmable"] = wasmExports2["r"];
    _nam_setSlimmableSize = Module["_nam_setSlimmableSize"] = wasmExports2["s"];
    _nam_getSlimmableBreakpointCount = Module["_nam_getSlimmableBreakpointCount"] = wasmExports2["t"];
    _nam_getSlimmableBreakpoint = Module["_nam_getSlimmableBreakpoint"] = wasmExports2["u"];
    _nam_hasLoudness = Module["_nam_hasLoudness"] = wasmExports2["v"];
    _nam_getLoudness = Module["_nam_getLoudness"] = wasmExports2["w"];
    _nam_setNormalize = Module["_nam_setNormalize"] = wasmExports2["x"];
    _nam_hasInputLevel = Module["_nam_hasInputLevel"] = wasmExports2["y"];
    _nam_getInputLevel = Module["_nam_getInputLevel"] = wasmExports2["z"];
    _nam_hasOutputLevel = Module["_nam_hasOutputLevel"] = wasmExports2["A"];
    _nam_getOutputLevel = Module["_nam_getOutputLevel"] = wasmExports2["B"];
    _nam_getExpectedSampleRate = Module["_nam_getExpectedSampleRate"] = wasmExports2["C"];
    _nam_getLastError = Module["_nam_getLastError"] = wasmExports2["D"];
    _nam_getVersion = Module["_nam_getVersion"] = wasmExports2["E"];
    _free = Module["_free"] = wasmExports2["F"];
    _malloc = Module["_malloc"] = wasmExports2["G"];
    ___trap = wasmExports2["H"];
    memory = wasmMemory = wasmExports2["i"];
    __indirect_function_table = wasmExports2["__indirect_function_table"];
  }
  var wasmImports = { h: __abort_js, g: _emscripten_resize_heap, b: _environ_get, c: _environ_sizes_get, d: _fd_close, e: _fd_read, f: _fd_seek, a: _fd_write };
  async function run() {
    preRun();
    if (ABORT) return;
    initRuntime();
    Module["onRuntimeInitialized"]?.();
    postRun();
  }
  var wasmExports;
  wasmExports = await createWasm();
  await run();
  ;
  return Module;
}
var nam_engine_default = createNamEngine;

// src/protocol.ts
var NAM_PROCESSOR_NAME = "nam-processor";
var INPUT_GAIN = "inputGain";
var OUTPUT_GAIN = "outputGain";

// src/worklet.ts
var RENDER_QUANTUM_FRAMES = 128;
var FADE_IN_FRAMES = 1024;
var modulePromise = null;
var dbToLinear = (db) => Math.pow(10, db / 20);
var NamProcessor = class extends AudioWorkletProcessor {
  constructor() {
    super();
    this.module = null;
    this.instanceId = 0;
    this.hasModel = false;
    this.destroyed = false;
    // Cached view into the instance's wasm-side audio buffer. Re-derived when
    // memory growth replaces the underlying ArrayBuffer.
    this.bufferPtr = 0;
    this.bufferView = null;
    // Frames left in the post-model-swap fade-in.
    this.fadeInRemaining = 0;
    // Input calibration: the interface's full-scale level, and the trim that
    // brings it to the level the loaded model was captured at.
    this.calibrationDbu = null;
    this.trim = 1;
    // Last quantum's gains, so a change ramps across the next one.
    this.inputGain = 1;
    this.outputGain = 1;
    this.port.onmessage = (event) => {
      void this.handleRequest(event.data);
    };
  }
  static get parameterDescriptors() {
    return [INPUT_GAIN, OUTPUT_GAIN].map((name) => ({
      name,
      defaultValue: 1,
      minValue: 0,
      automationRate: "k-rate"
    }));
  }
  async handleRequest(request) {
    try {
      switch (request.type) {
        case "init": {
          modulePromise ?? (modulePromise = nam_engine_default({
            wasmBinary: request.wasmBytes,
            locateFile: (path) => path
          }));
          this.module = await modulePromise;
          this.instanceId = this.module._nam_createInstance(
            sampleRate,
            RENDER_QUANTUM_FRAMES
          );
          this.bufferPtr = this.module._nam_getBuffer(this.instanceId);
          this.respond(request.requestId);
          break;
        }
        case "load-model": {
          const module = this.requireModule();
          const byteLength = module.lengthBytesUTF8(request.json) + 1;
          const ptr = module._malloc(byteLength);
          module.stringToUTF8(request.json, ptr, byteLength);
          const ok = module._nam_loadModel(
            this.instanceId,
            ptr,
            request.slimSize
          );
          module._free(ptr);
          if (!ok) {
            throw new Error(
              module.UTF8ToString(module._nam_getLastError()) || "model load failed"
            );
          }
          this.bufferView = null;
          this.hasModel = true;
          this.fadeInRemaining = FADE_IN_FRAMES;
          this.updateTrim();
          this.respond(request.requestId, this.readModelInfo(module));
          break;
        }
        case "unload-model": {
          this.requireModule()._nam_unloadModel(this.instanceId);
          this.hasModel = false;
          this.updateTrim();
          this.respond(request.requestId);
          break;
        }
        case "set-normalize": {
          this.requireModule()._nam_setNormalize(
            this.instanceId,
            request.normalize ? 1 : 0
          );
          this.respond(request.requestId);
          break;
        }
        case "set-calibration": {
          this.calibrationDbu = request.inputLevelDbu;
          this.updateTrim();
          this.respond(request.requestId);
          break;
        }
        case "set-slim-size": {
          this.requireModule()._nam_setSlimmableSize(
            this.instanceId,
            request.slimSize
          );
          this.fadeInRemaining = FADE_IN_FRAMES;
          this.respond(request.requestId);
          break;
        }
        case "destroy": {
          if (this.module !== null && this.instanceId > 0) {
            this.module._nam_destroyInstance(this.instanceId);
          }
          this.instanceId = 0;
          this.hasModel = false;
          this.destroyed = true;
          this.respond(request.requestId);
          this.port.onmessage = null;
          break;
        }
      }
    } catch (error) {
      const message = {
        type: "response",
        requestId: request.requestId,
        ok: false,
        error: error instanceof Error ? error.message : String(error)
      };
      this.port.postMessage(message);
    }
  }
  requireModule() {
    if (this.module === null || this.instanceId <= 0) {
      throw new Error("worklet not initialized");
    }
    return this.module;
  }
  respond(requestId, modelInfo) {
    const message = {
      type: "response",
      requestId,
      ok: true,
      ...modelInfo !== void 0 ? { modelInfo } : {}
    };
    this.port.postMessage(message);
  }
  readModelInfo(module) {
    const id = this.instanceId;
    const slimBreakpoints = [];
    const count = module._nam_getSlimmableBreakpointCount(id);
    for (let i = 0; i < count; i++) {
      slimBreakpoints.push(module._nam_getSlimmableBreakpoint(id, i));
    }
    const sampleRate2 = module._nam_getExpectedSampleRate(id);
    return {
      slimmable: module._nam_isSlimmable(id) === 1,
      slimBreakpoints,
      loudnessDb: module._nam_hasLoudness(id) ? module._nam_getLoudness(id) : null,
      inputLevelDbu: module._nam_hasInputLevel(id) ? module._nam_getInputLevel(id) : null,
      outputLevelDbu: module._nam_hasOutputLevel(id) ? module._nam_getOutputLevel(id) : null,
      sampleRate: sampleRate2 > 0 ? sampleRate2 : null
    };
  }
  /** Unity unless calibrated and the model states its input level. */
  updateTrim() {
    const module = this.module;
    const id = this.instanceId;
    this.trim = module !== null && this.hasModel && this.calibrationDbu !== null && module._nam_hasInputLevel(id) === 1 ? dbToLinear(this.calibrationDbu - module._nam_getInputLevel(id)) : 1;
  }
  /** Get the wasm-side audio buffer, re-derived after memory growth. */
  getBufferView(module) {
    if (this.bufferView === null || this.bufferView.buffer !== module.HEAPF32.buffer) {
      const offset = this.bufferPtr >> 2;
      this.bufferView = module.HEAPF32.subarray(
        offset,
        offset + RENDER_QUANTUM_FRAMES
      );
    }
    return this.bufferView;
  }
  /**
   * Render one quantum. Allocation-free on the steady-state path: indexed
   * loops, no iterators, cached heap view (WebKit's worklet heap does not
   * collect garbage aggressively).
   */
  process(inputs, outputs, parameters) {
    if (this.destroyed) return false;
    const input = inputs[0];
    const output = outputs[0];
    if (!output || output.length === 0) return true;
    const outputChannel = output[0];
    const inputChannel = input && input.length > 0 ? input[0] : null;
    const frames = outputChannel.length;
    if (inputChannel === null || frames > RENDER_QUANTUM_FRAMES) {
      outputChannel.fill(0);
      return true;
    }
    const inputTarget = parameters[INPUT_GAIN][0] * this.trim;
    const inputStep = (inputTarget - this.inputGain) / frames;
    let gain = this.inputGain;
    if (this.module === null || !this.hasModel) {
      for (let i = 0; i < frames; i++) {
        gain += inputStep;
        outputChannel[i] = inputChannel[i] * gain;
      }
    } else {
      const buffer = this.getBufferView(this.module);
      for (let i = 0; i < frames; i++) {
        gain += inputStep;
        buffer[i] = inputChannel[i] * gain;
      }
      this.module._nam_process(this.instanceId, frames);
      if (frames === RENDER_QUANTUM_FRAMES) {
        outputChannel.set(buffer);
      } else {
        for (let i = 0; i < frames; i++) outputChannel[i] = buffer[i];
      }
    }
    this.inputGain = inputTarget;
    const outputTarget = parameters[OUTPUT_GAIN][0];
    if (outputTarget !== 1 || this.outputGain !== 1) {
      const outputStep = (outputTarget - this.outputGain) / frames;
      gain = this.outputGain;
      for (let i = 0; i < frames; i++) {
        gain += outputStep;
        outputChannel[i] *= gain;
      }
      this.outputGain = outputTarget;
    }
    if (this.fadeInRemaining > 0) {
      for (let i = 0; i < frames && this.fadeInRemaining > 0; i++) {
        const progress = 1 - this.fadeInRemaining / FADE_IN_FRAMES;
        outputChannel[i] *= progress;
        this.fadeInRemaining--;
      }
    }
    return true;
  }
};
registerProcessor(NAM_PROCESSOR_NAME, NamProcessor);
