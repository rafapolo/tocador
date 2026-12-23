// #670-#681: the proxy filed an issue per stalled track, and each file turned out to be fine.
import { test, expect, describe } from 'bun:test';
import { veredictoDaFaixa } from '../lib/relato.js';

const audio = { status: 200, type: 'audio/mpeg', length: 2_172_132 };
describe('veredictoDaFaixa', () => {
  test('the file is there: not a defect', () => {
    expect(veredictoDaFaixa(audio)).toBe('tocavel');
    expect(veredictoDaFaixa({ ...audio, status: 206 })).toBe('tocavel');
  });
  test.each([500, 502, 503, 504, 429])('a %d says nothing about the file', status => {
    expect(veredictoDaFaixa({ status, type: 'text/html', length: 160 })).toBe('passageiro');
  });
  test('no answer at all is not a defect either', () => expect(veredictoDaFaixa(null)).toBe('passageiro'));
  test('missing, refused, empty or not audio is still filed', () => {
    expect(veredictoDaFaixa({ status: 404, type: 'text/plain', length: 9 })).toBe('defeito');
    expect(veredictoDaFaixa({ status: 403, type: 'text/plain', length: 9 })).toBe('defeito');
    expect(veredictoDaFaixa({ ...audio, length: 0 })).toBe('defeito');
    expect(veredictoDaFaixa({ ...audio, type: 'text/html' })).toBe('defeito');
    expect(veredictoDaFaixa({ status: 200, type: null, length: 0 })).toBe('defeito');
  });
});
