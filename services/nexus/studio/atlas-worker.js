// Single-use worker. Nexus forbids network access here, including RPC.
self.onmessage = async ({data: {wasm, witness, key, context, minimum}}) => {
  try {
    if (!/^[0-9a-f]{64}$/.test(context) || !Number.isInteger(minimum) || minimum < 1 || minimum > 16 ||
        !witness.byteLength || witness.byteLength > 128 * 1024 || !key.byteLength || key.byteLength > 64 * 1024 * 1024)
      throw Error();
    let api;
    const {instance} = await WebAssembly.instantiate(wasm, {env: {
      random_fill(ptr, len) {
        const bytes = new Uint8Array(api.memory.buffer, ptr, len);
        for (let i = 0; i < len; i += 65536) crypto.getRandomValues(bytes.subarray(i, i + 65536));
      },
    }});
    api = instance.exports;
    const size = witness.byteLength + 64 + key.byteLength;
    const address = api.reserve(size);
    const input = new Uint8Array(api.memory.buffer, address, size);
    input.set(new Uint8Array(witness));
    input.set(new TextEncoder().encode(context), witness.byteLength);
    input.set(new Uint8Array(key), witness.byteLength + 64);
    const length = api.prove(witness.byteLength, minimum);
    if (!length || length > 128 * 1024) throw Error();
    const output = new Uint8Array(api.memory.buffer, api.output(), length);
    self.postMessage(JSON.parse(new TextDecoder().decode(output)));
  } catch {
    self.postMessage({error: 'Local proving failed. Check the files and browser memory.'});
  } finally {
    self.close();
  }
};
