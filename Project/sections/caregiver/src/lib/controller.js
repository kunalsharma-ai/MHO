const listeners = new Set();
let list = [];
let actions = null;
let pending = null; // an open() that arrives before App attaches

export const controller = {
  attach(next) {
    actions = next;
    if (next && pending != null) { const id = pending; pending = null; next.open(id); }
  },
  publish(next) {
    list = next;
    listeners.forEach((fn) => fn(list));
  },
  items: () => list,
  open: (id) => (actions ? actions.open(id) : (pending = id, undefined)),
  subscribe(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
};
