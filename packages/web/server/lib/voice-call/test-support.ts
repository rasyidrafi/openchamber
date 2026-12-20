import type { Server } from 'node:http';
import { isString } from '../shared/object-guards.js';

export const addressOf = (server: Server) => {
  const address = server.address();
  if (!address || isString(address)) throw new Error('Expected a TCP server');
  return `http://127.0.0.1:${address.port}`;
};

export function deferred<T>() {
  let resolve: (value: T) => void = () => { throw new Error('Deferred promise was not initialized'); };
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}
