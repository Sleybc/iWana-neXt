import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from '@jest/globals';
import { useMediaQuery } from './use-media-query';

function Probe({ snapshot }: { snapshot: boolean }) {
  return <span>{String(useMediaQuery('(min-width: 1024px)', snapshot))}</span>;
}

describe('useMediaQuery en el servidor', () => {
  it('el render de servidor usa el serverSnapshot', () => {
    expect(renderToStaticMarkup(<Probe snapshot />)).toBe('<span>true</span>');
    expect(renderToStaticMarkup(<Probe snapshot={false} />)).toBe('<span>false</span>');
  });
});
