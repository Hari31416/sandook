// The containment probe. It asks its parent for a URL, requests it, and says whether it arrived.
const SCRIPT = `
addEventListener("message", function probe(event) {
  if (event.source !== parent || event.data?.type !== "sandook:probe") return;
  removeEventListener("message", probe);
  const answer = (reached) => parent.postMessage({ type: "sandook:probed", reached }, "*");
  fetch(event.data.url, { mode: "no-cors", cache: "no-store" }).then(() => answer(true), () => answer(false));
});
parent.postMessage({ type: "sandook:ready" }, "*");
`;

export const PROBE_DOCUMENT = `<!doctype html><meta charset="utf-8"><body><script>${SCRIPT}</script></body>`;
