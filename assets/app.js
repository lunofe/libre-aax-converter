(function () {
    const FIXED_KEY = [
        0x77, 0x21, 0x4d, 0x4b, 0x19, 0x6a, 0x87, 0xcd,
        0x52, 0x00, 0x45, 0xfd, 0x20, 0xa5, 0x1d, 0x67,
    ];

    const FFMPEG_CORE_JS = "data:application/javascript;base64," + window.__FFMPEG_CORE_JS_B64;
    const FFMPEG_CORE_WASM = "data:application/wasm;base64," + window.__FFMPEG_CORE_WASM_B64;
    const FFMPEG_JS = "data:application/javascript;base64," + window.__FFMPEG_JS_B64;

    const fileInput = document.getElementById("aaxFile");
    let lastChecksum = "";
    const activationBytesInput = document.getElementById("activationBytes");
    const verifyBtn = document.getElementById("verifyBtn");
    const resolveBtn = document.getElementById("resolveBtn");
    const verifyHint = document.getElementById("verifyHint");
    const resolveHint = document.getElementById("resolveHint");
    const VERIFY_HINT_TEXT = verifyHint.textContent;
    const RESOLVE_HINT_TEXT = resolveHint.textContent;
    const formatSelect = document.getElementById("outputFormat");
    const convertBtn = document.getElementById("convertBtn");
    const convertStatus = document.getElementById("convertStatus");
    const fileMemoryHint = document.getElementById("fileMemoryHint");

    const MEMORY_BASE_GB = 0.5;
    const MEMORY_FACTOR = 7;

    let selectedFile = null;
    let fileLoaded = false;
    let activationVerified = false;

    function updateGating() {
        activationBytesInput.disabled = !fileLoaded;
        verifyBtn.disabled = !fileLoaded;
        resolveBtn.disabled = !fileLoaded;

        const canConvert = fileLoaded && activationVerified;
        formatSelect.disabled = !canConvert;
        convertBtn.disabled = !canConvert;
    }

    function showMemoryHint(container, textTag) {
        container.textContent = "";
        if (!fileLoaded || !selectedFile) {
            return;
        }

        const neededGb = Math.ceil((MEMORY_BASE_GB + (selectedFile.size / 1073741824) * MEMORY_FACTOR) * 2) / 2;
        const text = document.createElement(textTag);
        text.appendChild(document.createTextNode(
            "For this audiobook, your device needs about " + neededGb + " GB of memory (RAM)."
        ));

        const deviceGb = navigator.deviceMemory;
        if (typeof deviceGb === "number" && deviceGb < neededGb) {
            text.appendChild(document.createElement("br"));
            text.appendChild(document.createTextNode(
                "⚠️ Your device seems to have only about " + deviceGb + " GB of memory (RAM), so this may fail. Closing other tabs and programs can help."
            ));
        }
        container.appendChild(text);
    }

    function resetHints() {
        verifyHint.textContent = VERIFY_HINT_TEXT;
        resolveHint.textContent = RESOLVE_HINT_TEXT;
    }

    function updateMemoryHints() {
        showMemoryHint(fileMemoryHint, "p");
        showMemoryHint(convertStatus, "small");
    }

    function bytesToHex(bytes) {
        return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
    }

    function hexToBytes(hex) {
        if (hex.length % 2 !== 0) {
            throw new Error("Hex input must have an even length.");
        }
        const out = [];
        for (let i = 0; i < hex.length; i += 2) {
            out.push(parseInt(hex.slice(i, i + 2), 16));
        }
        return out;
    }

    async function sha1Bytes(data) {
        const input = new Uint8Array(data);
        const digest = await crypto.subtle.digest("SHA-1", input);
        return Array.from(new Uint8Array(digest));
    }

    async function hashAudible(plainBytes) {
        const intermediateKey = await sha1Bytes(FIXED_KEY.concat(plainBytes));
        const intermediateIv = await sha1Bytes(
            FIXED_KEY.concat(intermediateKey).concat(plainBytes)
        );
        return sha1Bytes(intermediateKey.slice(0, 16).concat(intermediateIv.slice(0, 16)));
    }

    async function calculateChecksum(activationBytesHex) {
        const activationBytes = hexToBytes(activationBytesHex.toLowerCase());
        if (activationBytes.length !== 4) {
            throw new Error("Activation bytes must be exactly 8 hex characters.");
        }
        const hash = await hashAudible(activationBytes);
        return bytesToHex(hash);
    }

    async function extractChecksum(file) {
        const part = file.slice(653, 653 + 20);
        const buf = await part.arrayBuffer();
        return bytesToHex(new Uint8Array(buf));
    }

    function parseRtMeta(fileName) {
        const match = fileName.match(/^([^_]+)_([^_]+)_(\d+)_(\d+)x(\d+)_\d+\.rt$/i);
        if (!match) {
            throw new Error("Unsupported table filename: " + fileName);
        }

        const hashRoutine = match[1].toLowerCase();
        const charsetDef = match[2].toLowerCase();
        const tableIndex = Number(match[3]);
        const chainLen = Number(match[4]);
        const chainCount = Number(match[5]);

        if (hashRoutine !== "audible") {
            throw new Error("Only audible tables are supported.");
        }
        if (charsetDef !== "byte#4-4") {
            throw new Error("Only byte#4-4 tables are supported.");
        }

        return { tableIndex, chainLen, chainCount };
    }

    function base64ToUint8(b64) {
        const bin = atob(b64);
        const len = bin.length;
        const out = new Uint8Array(len);
        for (let i = 0; i < len; i += 1) {
            out[i] = bin.charCodeAt(i);
        }
        return out;
    }

    function loadScriptOnce(src) {
        return new Promise((resolve, reject) => {
            const script = document.createElement("script");
            script.src = src;
            script.onload = () => resolve(script);
            script.onerror = () => reject(new Error("Failed to load " + src));
            document.head.appendChild(script);
        });
    }

    function makeRainbowCore() {
        const FIXED = [
            0x77, 0x21, 0x4d, 0x4b, 0x19, 0x6a, 0x87, 0xcd,
            0x52, 0x00, 0x45, 0xfd, 0x20, 0xa5, 0x1d, 0x67,
        ];
        const words = new Int32Array(80);
        const block = new Uint8Array(64);
        const keyMsg = new Uint8Array(20);
        const ivMsg = new Uint8Array(40);
        const finalMsg = new Uint8Array(32);
        const key = new Uint8Array(20);
        const iv = new Uint8Array(20);
        const digest = new Uint8Array(20);
        keyMsg.set(FIXED);
        ivMsg.set(FIXED);

        function sha1(message, length, out) {
            block.fill(0);
            block.set(message.subarray(0, length));
            block[length] = 0x80;
            block[62] = (length * 8) >>> 8;
            block[63] = (length * 8) & 0xff;
            for (let i = 0; i < 16; i += 1) {
                words[i] = (block[i * 4] << 24) | (block[i * 4 + 1] << 16) | (block[i * 4 + 2] << 8) | block[i * 4 + 3];
            }
            for (let i = 16; i < 80; i += 1) {
                const x = words[i - 3] ^ words[i - 8] ^ words[i - 14] ^ words[i - 16];
                words[i] = (x << 1) | (x >>> 31);
            }
            let a = 0x67452301;
            let b = 0xefcdab89 | 0;
            let c = 0x98badcfe | 0;
            let d = 0x10325476;
            let e = 0xc3d2e1f0 | 0;
            for (let i = 0; i < 80; i += 1) {
                let f;
                let k;
                if (i < 20) {
                    f = (b & c) | (~b & d);
                    k = 0x5a827999;
                } else if (i < 40) {
                    f = b ^ c ^ d;
                    k = 0x6ed9eba1;
                } else if (i < 60) {
                    f = (b & c) | (b & d) | (c & d);
                    k = 0x8f1bbcdc | 0;
                } else {
                    f = b ^ c ^ d;
                    k = 0xca62c1d6 | 0;
                }
                const t = (((a << 5) | (a >>> 27)) + f + e + k + words[i]) | 0;
                e = d;
                d = c;
                c = (b << 30) | (b >>> 2);
                b = a;
                a = t;
            }
            const h = [
                (0x67452301 + a) | 0,
                (0xefcdab89 + b) | 0,
                (0x98badcfe + c) | 0,
                (0x10325476 + d) | 0,
                (0xc3d2e1f0 + e) | 0,
            ];
            for (let i = 0; i < 5; i += 1) {
                out[i * 4] = h[i] >>> 24;
                out[i * 4 + 1] = (h[i] >>> 16) & 0xff;
                out[i * 4 + 2] = (h[i] >>> 8) & 0xff;
                out[i * 4 + 3] = h[i] & 0xff;
            }
            return out;
        }

        function hashAudibleIndex(index) {
            const p0 = index >>> 24;
            const p1 = (index >>> 16) & 0xff;
            const p2 = (index >>> 8) & 0xff;
            const p3 = index & 0xff;
            keyMsg[16] = p0;
            keyMsg[17] = p1;
            keyMsg[18] = p2;
            keyMsg[19] = p3;
            sha1(keyMsg, 20, key);
            ivMsg.set(key, 16);
            ivMsg[36] = p0;
            ivMsg[37] = p1;
            ivMsg[38] = p2;
            ivMsg[39] = p3;
            sha1(ivMsg, 40, iv);
            finalMsg.set(key.subarray(0, 16), 0);
            finalMsg.set(iv.subarray(0, 16), 16);
            return sha1(finalMsg, 32, digest);
        }

        function hashToIndex(hash, tableIndex, pos) {
            return ((hash[0] | (hash[1] << 8) | (hash[2] << 16) | (hash[3] << 24)) + 65536 * tableIndex + pos) >>> 0;
        }

        function hashEquals(hash, target) {
            for (let i = 0; i < 20; i += 1) {
                if (hash[i] !== target[i]) {
                    return false;
                }
            }
            return true;
        }

        function toHex(index) {
            const hex = (value) => value.toString(16).padStart(2, "0");
            return hex(index >>> 24) + hex((index >>> 16) & 0xff) + hex((index >>> 8) & 0xff) + hex(index & 0xff);
        }

        function search(buffer, tableIndex, chainLen, target, posFrom, posTo, report) {
            const view = new DataView(buffer);
            const recordCount = Math.floor(buffer.byteLength / 8);
            let steps = 0;
            for (let guessedPos = posTo; guessedPos >= posFrom; guessedPos -= 1) {
                let index = hashToIndex(target, tableIndex, guessedPos);
                for (let pos = guessedPos + 1; pos <= chainLen - 2; pos += 1) {
                    index = hashToIndex(hashAudibleIndex(index), tableIndex, pos);
                    steps += 1;
                }

                let low = 0;
                let high = recordCount - 1;
                let found = -1;
                while (low <= high) {
                    const mid = (low + high) >>> 1;
                    const value = view.getUint32(mid * 8 + 4, true);
                    if (value === index) {
                        found = mid;
                        break;
                    }
                    if (value < index) {
                        low = mid + 1;
                    } else {
                        high = mid - 1;
                    }
                }

                if (found >= 0) {
                    let from = found;
                    let to = found;
                    while (from > 0 && view.getUint32((from - 1) * 8 + 4, true) === index) {
                        from -= 1;
                    }
                    while (to < recordCount - 1 && view.getUint32((to + 1) * 8 + 4, true) === index) {
                        to += 1;
                    }
                    for (let i = from; i <= to; i += 1) {
                        let candidate = view.getUint32(i * 8, true);
                        for (let pos = 0; pos < guessedPos; pos += 1) {
                            candidate = hashToIndex(hashAudibleIndex(candidate), tableIndex, pos);
                            steps += 1;
                        }
                        steps += 1;
                        if (hashEquals(hashAudibleIndex(candidate), target)) {
                            if (report && steps) {
                                report(steps);
                            }
                            return toHex(candidate);
                        }
                    }
                }

                if ((guessedPos & 1023) === 0 && report) {
                    report(steps);
                    steps = 0;
                }
            }
            if (report && steps) {
                report(steps);
            }
            return null;
        }

        return { search };
    }

    const SEARCH_CORE_SOURCE = "(" + makeRainbowCore.toString() + ")";

    function buildWorkerSource() {
        return "var __core = " + SEARCH_CORE_SOURCE + "();\n"
            + "onmessage = function (event) {\n"
            + "    var data = event.data;\n"
            + "    if (data === 'ping') { postMessage('pong'); return; }\n"
            + "    var found = __core.search(data.buffer, data.tableIndex, data.chainLen, data.target, data.posFrom, data.posTo, function (steps) { postMessage({ type: 'progress', steps: steps }); });\n"
            + "    postMessage({ type: 'done', found: found });\n"
            + "};\n";
    }

    function probeWorker(url, timeoutMs) {
        return new Promise((resolve) => {
            let worker;
            try {
                worker = new Worker(url);
            } catch (err) {
                resolve(false);
                return;
            }
            const finish = (ok) => {
                clearTimeout(timer);
                worker.onmessage = null;
                worker.onerror = null;
                try {
                    worker.terminate();
                } catch (_e) { }
                resolve(ok);
            };
            const timer = setTimeout(() => finish(false), timeoutMs);
            worker.onmessage = (event) => finish(event.data === "pong");
            worker.onerror = () => finish(false);
            worker.postMessage("ping");
        });
    }

    function searchTableWithWorkers(workers, buffer, tableIndex, chainLen, target, report) {
        return new Promise((resolve, reject) => {
            const workerCount = workers.length;
            const totalPositions = chainLen - 1;
            let remaining = workerCount;
            let settled = false;

            const cleanup = () => {
                workers.forEach((worker) => {
                    worker.onmessage = null;
                    worker.onerror = null;
                });
            };

            workers.forEach((worker, i) => {
                const posFrom = Math.floor((i * totalPositions) / workerCount);
                const posTo = Math.floor(((i + 1) * totalPositions) / workerCount) - 1;

                worker.onmessage = (event) => {
                    const data = event.data;
                    if (data.type === "progress") {
                        if (report) {
                            report(data.steps);
                        }
                    } else if (data.type === "done") {
                        if (settled) {
                            return;
                        }
                        if (data.found) {
                            settled = true;
                            cleanup();
                            resolve(data.found);
                            return;
                        }
                        remaining -= 1;
                        if (remaining === 0) {
                            settled = true;
                            cleanup();
                            resolve(null);
                        }
                    }
                };
                worker.onerror = (err) => {
                    if (settled) {
                        return;
                    }
                    settled = true;
                    cleanup();
                    reject(new Error("Worker failed: " + (err.message || "error")));
                };

                const copy = buffer.slice(0);
                worker.postMessage({
                    buffer: copy,
                    tableIndex,
                    chainLen,
                    target,
                    posFrom,
                    posTo,
                }, [copy]);
            });
        });
    }

    async function searchTableOnMainThread(core, buffer, tableIndex, chainLen, target, report) {
        const CHUNK = 64;
        for (let high = chainLen - 2; high >= 0; high -= CHUNK) {
            const low = Math.max(0, high - CHUNK + 1);
            const found = core.search(buffer, tableIndex, chainLen, target, low, high, report);
            if (found) {
                return found;
            }
            await new Promise((resolve) => setTimeout(resolve, 0));
        }
        return null;
    }

    async function resolveFromPackagedTables(checksumHex, onUpdate) {
        const manifest = window.__AAX_TABLE_MANIFEST;
        if (!manifest || !manifest.length) {
            throw new Error("Packaged tables not found.");
        }

        const target = new Uint8Array(hexToBytes(checksumHex));
        const entries = manifest.map((entry) => ({ entry, meta: parseRtMeta(entry.name) }));
        const numTables = entries.length;

        let workers = null;
        const workerUrl = URL.createObjectURL(new Blob([buildWorkerSource()], { type: "application/javascript" }));
        if (await probeWorker(workerUrl, 4000)) {
            const workerCount = Math.max(1, Math.min(navigator.hardwareConcurrency || 2, 8));
            workers = [];
            for (let i = 0; i < workerCount; i += 1) {
                workers.push(new Worker(workerUrl));
            }
        }
        URL.revokeObjectURL(workerUrl);

        const mainCore = workers ? null : makeRainbowCore();
        const startTime = Date.now();
        let globalSteps = 0;

        const terminateWorkers = () => {
            if (workers) {
                workers.forEach((worker) => worker.terminate());
                workers = null;
            }
        };

        try {
            for (let t = 0; t < entries.length; t += 1) {
                const { entry, meta } = entries[t];
                const script = await loadScriptOnce(entry.file);
                const registry = window.__AAX_TABLES || {};
                const b64 = registry[entry.name];
                if (!b64) {
                    throw new Error("Table data missing after load: " + entry.name);
                }

                const buffer = base64ToUint8(b64).buffer;
                const chainLen = meta.chainLen;
                const estPerTable = ((chainLen - 1) * (chainLen - 2)) / 2;
                let tableSteps = 0;

                const report = (delta) => {
                    tableSteps += delta;
                    globalSteps += delta;
                    if (!onUpdate) {
                        return;
                    }
                    const fraction = Math.min(1, (t + Math.min(1, tableSteps / estPerTable)) / numTables);
                    const elapsed = (Date.now() - startTime) / 1000;
                    const speed = elapsed > 0 ? globalSteps / elapsed : 0;
                    const perTableSeconds = speed > 0 ? estPerTable / speed : 0;
                    onUpdate(fraction, perTableSeconds);
                };

                let activation = null;
                if (workers) {
                    try {
                        activation = await searchTableWithWorkers(workers, buffer, meta.tableIndex, chainLen, target, report);
                    } catch (err) {
                        terminateWorkers();
                        const fallbackCore = makeRainbowCore();
                        activation = await searchTableOnMainThread(fallbackCore, buffer, meta.tableIndex, chainLen, target, report);
                    }
                } else {
                    activation = await searchTableOnMainThread(mainCore, buffer, meta.tableIndex, chainLen, target, report);
                }

                delete registry[entry.name];
                if (script && script.parentNode) {
                    script.parentNode.removeChild(script);
                }

                if (activation) {
                    return activation;
                }
            }
        } finally {
            terminateWorkers();
        }

        return null;
    }

    function getCodecArgs(format) {
        if (format === "m4b") {
            return ["-c", "copy"];
        }
        if (format === "mp3") {
            return ["-c:a", "libmp3lame"];
        }
        throw new Error("Unsupported format: " + format);
    }

    function buildOutputName(inputName, format) {
        const dot = inputName.lastIndexOf(".");
        const base = dot > 0 ? inputName.slice(0, dot) : inputName;
        return (base || "output") + "." + format;
    }

    function downloadBytes(data, fileName, mimeType) {
        const blob = new Blob([data.buffer], { type: mimeType });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = fileName;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 40000);
    }

    async function loadFreshFfmpeg() {
        if (!window.FFmpeg || !window.FFmpeg.createFFmpeg || !window.FFmpeg.fetchFile) {
            throw new Error("FFmpeg wasm loader is missing.");
        }

        const createFFmpeg = window.FFmpeg.createFFmpeg;
        const ffmpegInstance = createFFmpeg({
            log: true,
            mainName: "main",
            corePath: FFMPEG_CORE_JS,
            wasmPath: FFMPEG_CORE_WASM,
        });

        try {
            await ffmpegInstance.load();
        } catch (err) {
            throw new Error(
                "Failed to load the embedded ffmpeg core. Original error: " + err.message
            );
        }

        return ffmpegInstance;
    }

    function buildConvertWorkerSource() {
        return [
            "self.document = { currentScript: { src: '' }, getElementsByTagName: function () { return [{}]; }, createElement: function () { return {}; }, head: { appendChild: function () { } } };",
            "var ff = null;",
            "onmessage = async function (event) {",
            "    var d = event.data;",
            "    try {",
            "        if (d.type === 'init') {",
            "            importScripts(d.ffmpegJs);",
            "            ff = self.FFmpeg.createFFmpeg({ log: false, mainName: 'main', corePath: d.coreJs, wasmPath: d.coreWasm });",
            "            ff.setProgress(function (p) { postMessage({ type: 'progress', ratio: p.ratio, time: p.time, duration: p.duration }); });",
            "            await ff.load();",
            "            postMessage({ type: 'ready' });",
            "        } else if (d.type === 'run') {",
            "            ff.FS('writeFile', d.inName, new Uint8Array(d.input));",
            "            await ff.run.apply(ff, d.args);",
            "            var out = ff.FS('readFile', d.outName);",
            "            try { ff.FS('unlink', d.inName); } catch (e) { }",
            "            try { ff.FS('unlink', d.outName); } catch (e) { }",
            "            postMessage({ type: 'done', output: out.buffer }, [out.buffer]);",
            "        }",
            "    } catch (err) {",
            "        postMessage({ type: d.type === 'init' ? 'init-error' : 'run-error', message: String(err && err.message || err) });",
            "    }",
            "};",
        ].join("\n");
    }

    function startConvertWorker() {
        return new Promise((resolve) => {
            let worker;
            let url;
            try {
                url = URL.createObjectURL(new Blob([buildConvertWorkerSource()], { type: "application/javascript" }));
                worker = new Worker(url);
            } catch (err) {
                resolve(null);
                return;
            }
            const timer = setTimeout(() => {
                worker.onmessage = null;
                worker.onerror = null;
                try { worker.terminate(); } catch (_e) { }
                URL.revokeObjectURL(url);
                resolve(null);
            }, 30000);
            worker.onmessage = (event) => {
                const data = event.data;
                if (data.type === "progress") {
                    return;
                }
                clearTimeout(timer);
                URL.revokeObjectURL(url);
                if (data.type === "ready") {
                    resolve(worker);
                } else {
                    try { worker.terminate(); } catch (_e) { }
                    resolve(null);
                }
            };
            worker.onerror = () => {
                clearTimeout(timer);
                URL.revokeObjectURL(url);
                try { worker.terminate(); } catch (_e) { }
                resolve(null);
            };
            worker.postMessage({ type: "init", ffmpegJs: FFMPEG_JS, coreJs: FFMPEG_CORE_JS, coreWasm: FFMPEG_CORE_WASM });
        });
    }

    function runConvertInWorker(worker, inName, inputBuffer, args, outName, onProgress) {
        return new Promise((resolve, reject) => {
            worker.onmessage = (event) => {
                const data = event.data;
                if (data.type === "progress") {
                    onProgress(data);
                } else if (data.type === "done") {
                    resolve(new Uint8Array(data.output));
                } else if (data.type === "run-error") {
                    reject(new Error(data.message));
                }
            };
            worker.onerror = () => reject(new Error("The conversion worker stopped unexpectedly."));
            worker.postMessage({ type: "run", inName, input: inputBuffer, args, outName }, [inputBuffer]);
        });
    }

    fileInput.addEventListener("change", async function () {
        const file = fileInput.files && fileInput.files[0];
        activationBytesInput.value = "";
        resetHints();
        activationVerified = false;

        if (!file) {
            selectedFile = null;
            fileLoaded = false;
            lastChecksum = "...";
            updateGating();
            updateMemoryHints();
            return;
        }

        selectedFile = file;

        try {
            lastChecksum = await extractChecksum(file);
            fileLoaded = true;
        } catch (err) {
            lastChecksum = "⚠️ error: " + err.message;
            fileLoaded = false;
        }
        updateGating();
        updateMemoryHints();
    });

    activationBytesInput.addEventListener("input", function () {
        activationVerified = false;
        verifyHint.textContent = VERIFY_HINT_TEXT;
        updateGating();
    });

    verifyBtn.addEventListener("click", async function () {
        const checksum = (lastChecksum || "").trim().toLowerCase();
        const activation = activationBytesInput.value.trim().toLowerCase();

        if (!/^[0-9a-f]{8}$/i.test(activation)) {
            verifyHint.textContent = "⚠️ Activation bytes must be exactly 8 hex characters.";
            return;
        }

        try {
            const derived = await calculateChecksum(activation);
            if (derived === checksum) {
                verifyHint.textContent = "✅ Valid!";
                activationVerified = true;
            } else {
                verifyHint.textContent = "⛔ Doesn't match the file.";
                activationVerified = false;
            }
        } catch (err) {
            verifyHint.textContent = "⚠️ Verification failed: " + err.message;
            activationVerified = false;
        }
        updateGating();
    });

    resolveBtn.addEventListener("click", async function () {
        const checksum = (lastChecksum || "").trim().toLowerCase();
        resolveHint.textContent = "";
        verifyHint.textContent = VERIFY_HINT_TEXT;
        activationVerified = false;

        resolveBtn.disabled = true;
        resolveBtn.setAttribute("aria-busy", "true");

        const bar = document.createElement("progress");
        bar.max = 1;
        bar.value = 0;
        const note = document.createElement("span");
        note.textContent = "Searching…";
        resolveHint.appendChild(note);
        resolveHint.appendChild(bar);

        const onUpdate = (fraction) => {
            bar.value = fraction;
        };

        try {
            const activation = await resolveFromPackagedTables(checksum, onUpdate);
            const verified = activation && (await calculateChecksum(activation)) === checksum;
            resolveHint.textContent = RESOLVE_HINT_TEXT;
            if (!verified) {
                resolveHint.textContent = "⚠️ Activation bytes were not found in the packaged tables.";
                return;
            }
            activationBytesInput.value = activation;
            verifyHint.textContent = "✅ Valid! (found automatically)";
            activationVerified = true;
        } catch (err) {
            resolveHint.textContent = "⚠️ Local resolve failed: " + err.message;
        } finally {
            resolveBtn.removeAttribute("aria-busy");
            updateGating();
        }
    });

    convertBtn.addEventListener("click", async function () {
        const file = selectedFile;
        const activation = activationBytesInput.value.trim();
        const format = formatSelect.value;
        convertStatus.textContent = "";

        convertBtn.disabled = true;
        convertBtn.setAttribute("aria-busy", "true");

        const outputName = buildOutputName(file.name, format);
        const codecArgs = getCodecArgs(format);
        const inName = "input.aax";
        const outName = "output." + format;
        const args = ["-y", "-activation_bytes", activation, "-i", inName, ...codecArgs, outName];
        const mime = format === "mp3" ? "audio/mpeg" : "audio/" + format;

        const bar = document.createElement("progress");
        bar.max = 1;
        bar.value = 0;
        const note = document.createElement("small");
        note.textContent = "Converting…";

        try {
            convertStatus.appendChild(note);
            const inputBuffer = await file.arrayBuffer();
            const onProgress = (p) => {
                if (typeof p.ratio === "number" && p.ratio >= 0 && p.ratio <= 1) {
                    bar.value = p.ratio;
                }
            };
            const worker = await startConvertWorker();

            let output;
            if (worker) {
                convertStatus.insertBefore(document.createElement("br"), note);
                convertStatus.insertBefore(bar, convertStatus.firstChild);
                try {
                    output = await runConvertInWorker(worker, inName, inputBuffer, args, outName, onProgress);
                } finally {
                    try { worker.terminate(); } catch (_e) { }
                }
            } else {
                note.textContent = "Converting… this may take a while and freeze the tab on this browser.";
                const ffmpeg = await loadFreshFfmpeg();
                ffmpeg.FS("writeFile", inName, new Uint8Array(inputBuffer));
                await ffmpeg.run(...args);
                output = ffmpeg.FS("readFile", outName);
                try { ffmpeg.FS("unlink", inName); } catch (_e) { }
                try { ffmpeg.FS("unlink", outName); } catch (_e) { }
            }

            showMemoryHint(convertStatus, "small");
            downloadBytes(output, outputName, mime);
        } catch (err) {
            convertStatus.textContent = "⚠️ Conversion failed: " + err.message;
        } finally {
            convertBtn.removeAttribute("aria-busy");
            updateGating();
        }
    });

    updateGating();
})();
