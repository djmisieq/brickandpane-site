import { store } from './store.js';
import { tr } from './i18n.js';

export function showMailSignature(node, from) {
  if (!node || !from || !store.mailSignature) return;
  const { dataset } = node;
  dataset.sender = from;
  node.textContent = tr('Loading signature…');
  store.mailSignature(from).then((html) => {
    if (!node.isConnected || dataset.sender !== from) return;
    node.innerHTML = html;
    node.querySelectorAll('a').forEach((link) => link.removeAttribute('href'));
  }).catch(() => {
    if (node.isConnected && dataset.sender === from) node.textContent = tr('Signature preview unavailable. The mailbox signature is added on send.');
  });
}
