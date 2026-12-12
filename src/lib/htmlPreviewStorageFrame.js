(function installHtmlPreviewStorage(initial, persist) {
  const createStorage = (entries, save) => {
    const data = new Map(Object.entries(entries));
    const api = {
      get length() { return data.size; },
      key(index) { return [...data.keys()][Number(index)] ?? null; },
      getItem(key) { return data.get(String(key)) ?? null; },
      setItem(key, value) {
        key = String(key);
        value = String(value);
        data.set(key, value);
        save?.(data, { operation: 'setItem', key, value });
      },
      removeItem(key) {
        key = String(key);
        data.delete(key);
        save?.(data, { operation: 'removeItem', key });
      },
      clear() {
        data.clear();
        save?.(data, { operation: 'clear' });
      }
    };
    return new Proxy(api, {
      get(target, key) { return key in target ? Reflect.get(target, key) : data.get(String(key)); },
      set(_target, key, value) { api.setItem(key, value); return true; },
      deleteProperty(_target, key) { api.removeItem(key); return true; },
      ownKeys() { return [...data.keys()]; },
      getOwnPropertyDescriptor(_target, key) {
        return data.has(String(key)) ? { configurable: true, enumerable: true, writable: true, value: data.get(String(key)) } : undefined;
      }
    });
  };
  Object.defineProperty(window, 'localStorage', { configurable: true, value: createStorage(initial, persist) });
  Object.defineProperty(window, 'sessionStorage', { configurable: true, value: createStorage({}) });
})
