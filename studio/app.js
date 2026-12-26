// Mastermind Studio — entry point.
// Session token comes from the URL fragment (#t=...) and is sent on every API
// call by api.js. No build step: ES modules loaded straight from /studio/.
import { readToken } from './js/api.js';
import { S, loadAll, emit } from './js/store.js';
import { initUi } from './js/ui.js';

initUi();

if (!readToken()) {
  S.error = { status: 403, message: 'missing studio token' };
  emit();
} else {
  loadAll();
}
