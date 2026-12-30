import { expect, it } from 'vitest';
import { fitInside, imageFrom } from './attach';

const item = (kind: string, type: string, file: unknown = null) => ({ kind, type, getAsFile: () => file });
const data = (...items: unknown[]) => ({ items }) as unknown as DataTransfer;

it('takes the picture from a paste and leaves text alone', () => {
  const pic = { name: 'shot.png' };
  expect(imageFrom(data(item('string', 'text/plain'), item('file', 'image/png', pic)))).toBe(pic);
  expect(imageFrom(data(item('string', 'text/plain')))).toBeNull();
  expect(imageFrom(null)).toBeNull();
});

it('shrinks to fit and never enlarges', () => {
  expect(fitInside(3200, 1600, 1600)).toEqual([1600, 800]);
  expect(fitInside(300, 200, 1600)).toEqual([300, 200]);
});
