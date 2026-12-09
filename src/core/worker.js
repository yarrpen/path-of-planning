// Runs the solver off the UI thread.
importScripts('graph.js', 'solver.js');
const datasets = {};
self.onmessage = e => {
  const msg = e.data;
  if (msg.type === 'data') { datasets[msg.kind] = msg.data; return; }
  if (msg.type === 'solve') {
    const data = datasets[msg.kind];
    const t0 = performance.now();
    const graph = TreeGraph.buildGraph(data, { root: msg.root, avoid: msg.avoid });
    const res = SteinerSolver.solve(graph, msg.root, msg.targets);
    res.ms = Math.round(performance.now() - t0);
    self.postMessage({ type: 'result', id: msg.id, res });
  }
};
