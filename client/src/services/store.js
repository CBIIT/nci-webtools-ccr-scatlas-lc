import { create } from "zustand";

const UNSET = Symbol("unset");

// One piece of UI state in its own Zustand store. The setter takes a value or
// an updater function (prev => next). The initial value can be a resource
// (see resource.js): until the first set, readers get the resource's value and
// suspend while it loads.
export function createStore(initial) {
  const isResource = typeof initial?.read === "function";
  const store = create(() => ({ value: isResource ? UNSET : initial }));

  const current = () => {
    const { value } = store.getState();
    return value === UNSET ? initial.read() : value;
  };

  store.setValue = (update) => {
    const next = typeof update === "function" ? update(current()) : update;
    store.setState({ value: next });
  };
  store.current = current;
  return store;
}

export function useStoreValue(store) {
  const value = store((state) => state.value);
  return value === UNSET ? store.current() : value;
}

export function useSetStore(store) {
  return store.setValue;
}

export function useStoreState(store) {
  return [useStoreValue(store), store.setValue];
}
