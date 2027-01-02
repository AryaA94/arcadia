// Runs the game inside Arcadia's sandbox: no network, so files that would be downloaded come from packed/ instead.
self.createImageBitmap = undefined; // the model loader then reads its pictures through <img>, which needs no request
self.fetch = async q => {
  const f = new URL(typeof q === 'string' ? q : q.url ?? q.href, location.href).pathname.match(/\/((?:a|snd)\/[\w.-]+)$/);
  if (!f) throw new TypeError('not part of the game');
  const text = atob((await import('./packed/' + f[1] + '.js')).default), bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i);
  return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip')));
};
await Arcadia.ready(2500); // the saved garage and best times arrive with the hub's reply
await import('./main.js');
