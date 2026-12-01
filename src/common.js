// Shared model instance and naming helpers.
import { DRC_DATA } from './data.js';
import { DRCModel } from './drc.js';

export const model = new DRCModel(DRC_DATA);
export const NPH = model.NPH, BLANK_PH = model.BLANK_PH;

// The authors' phoneme codes → IPA (the Australian/British English set of the DRC language files)
const IPA = {
  '1': 'eɪ', '2': 'aɪ', '3': 'ɜː', '4': 'ɔɪ', '5': 'əʊ', '6': 'aʊ', '7': 'ɪə', '8': 'eə', '9': 'ɔː', '#': 'ɑː', '{': 'æ',
  'D': 'ð', 'E': 'e', 'I': 'ɪ', 'J': 'tʃ', 'N': 'ŋ', 'Q': 'ɒ', 'S': 'ʃ', 'T': 'θ', 'U': 'ʊ', 'V': 'ʌ', 'Z': 'ʒ', 'W': 'juː',
  '_': 'dʒ', 'i': 'iː', 'u': 'uː', 'j': 'j', 'x': 'x',
};
export const ipa = s => IPA[s] ?? s;
export const ipaStr = str => [...str].map(ipa).join('');
const LETTERS = 'abcdefghijklmnopqrstuvwxyz';
export const letterSym = l => (l === 26 ? '␣' : LETTERS[l]);
export const phonSym = i => (i === BLANK_PH ? '␣' : ipa(model.phonemes[i]));

export const RULE_COL = { multi: '#ffd166', cs: '#ff9e6b', two: '#ff8fc0', mphon: '#c99bff', sing: '#ff5aa0', out: '#9bf6ff', body: '#42f5c8' };
export const TIER_NAME = { multi: 'multi-letter', cs: 'context-sensitive', two: 'two-letter', mphon: 'x → ks', sing: 'single-letter', out: 'output rule', body: 'body–rime' };
export const TIER_SHORT = { multi: 'multi', cs: 'context', two: 'two-letter', mphon: 'x', sing: 'single', out: 'output', body: 'body–rime' };
export const POS_NAME = { A: 'any position', b: 'word-initial', m: 'medial', e: 'word-final' };

export function argmax(arr, off, n) { let b = 0, v = -1; for (let i = 0; i < n; i++) if (arr[off + i] > v) { v = arr[off + i]; b = i; } return [b, v]; }
// indices of the k largest values in arr[off .. off+n)
export function topK(arr, off, n, k) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const v = arr[off + i]; let j = out.length;
    while (j > 0 && arr[off + out[j - 1]] < v) j--;
    if (j < k) { out.splice(j, 0, i); if (out.length > k) out.pop(); }
  }
  return out;
}
