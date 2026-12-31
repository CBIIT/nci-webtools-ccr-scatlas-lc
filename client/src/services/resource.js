import { useEffect, useReducer } from "react";

// A value loaded once and kept for the life of the page. Reading it inside a
// component suspends until it arrives (the nearest <Suspense> shows its
// fallback) and throws to the nearest error boundary if the load failed.
// Nothing is loaded until the first read.
export function createResource(load) {
  let status = "idle";
  let value;
  let error;
  let promise;

  function start() {
    if (!promise) {
      let result;
      try {
        result = load();
      } catch (err) {
        result = Promise.reject(err);
      }
      // a plain (non-promise) value is available right away
      if (typeof result?.then !== "function") {
        status = "fulfilled";
        value = result;
        promise = Promise.resolve(result);
        return promise;
      }
      status = "pending";
      promise = result.then(
          (result) => {
            status = "fulfilled";
            value = result;
            return result;
          },
          (err) => {
            status = "rejected";
            error = err;
            throw err;
          },
        );
      // the rejection is reported through read(); don't also report it as
      // unhandled when nobody awaits the promise
      promise.catch(() => {});
    }
    return promise;
  }

  return {
    // the value as a promise, for loaders that build on other resources
    load: start,
    peek() {
      start();
      return { status, value, error };
    },
    read() {
      start();
      if (status === "fulfilled") return value;
      if (status === "rejected") throw error;
      throw promise;
    },
  };
}

// One resource per key (a string), created on first use and kept.
export function createResourceFamily(load) {
  const resources = new Map();
  return (key) => {
    if (!resources.has(key)) {
      resources.set(
        key,
        createResource(() => load(key)),
      );
    }
    return resources.get(key);
  };
}

// Reads a resource, suspending while it loads.
export function useResource(resource) {
  return resource.read();
}

// Reads a resource without suspending: { state: "loading" | "hasValue" |
// "hasError", contents }. Re-renders when the load settles.
export function useResourceLoadable(resource) {
  const [, rerender] = useReducer((n) => n + 1, 0);
  const { status, value, error } = resource.peek();

  useEffect(() => {
    if (status !== "pending") return;
    let live = true;
    const settle = () => live && rerender();
    resource.load().then(settle, settle);
    return () => {
      live = false;
    };
  }, [resource, status]);

  if (status === "fulfilled") return { state: "hasValue", contents: value };
  if (status === "rejected") return { state: "hasError", contents: error };
  return { state: "loading", contents: undefined };
}

// A loader that combines other resources: synchronous once they have all
// arrived, otherwise waits for them.
export function fromResources(resources, combine) {
  return () => {
    const states = resources.map((resource) => resource.peek());
    if (states.every((state) => state.status === "fulfilled")) {
      return combine(...states.map((state) => state.value));
    }
    return Promise.all(resources.map((resource) => resource.load())).then(
      (values) => combine(...values),
    );
  };
}
