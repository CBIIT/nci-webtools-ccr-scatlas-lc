// jest-dom adds custom matchers for asserting on DOM nodes,
// e.g. expect(element).toHaveTextContent(/react/i)
import "@testing-library/jest-dom";

// jsdom has no layout or scrolling
window.scrollTo = () => {};
