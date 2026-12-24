import type { CarId } from '../sim/cars';

// Side elevations share the running gear, with separate rooflines, glass and liveries.
const profiles = {
  gt90: {
    body: 'M5 37L7 24 30 21Q59 4 91 7Q104 7 131 22L168 28 177 34 178 42 8 42Z',
    glass: 'M46 21Q69 7 94 10Q104 11 124 22L87 22Z',
    trim: '<path d="M56 37 99 28 109 28 97 37Z" fill="#121920"/>',
    paint: '#5e6978', rim: '#b3bdc5',
  },
  kspec: {
    body: 'M4 36 7 19 38 17 53 6Q61 2 99 5L132 21 169 25 176 31 177 43 6 43Z',
    glass: 'M41 18 55 8Q67 5 97 8L123 21 86 20 83 7 80 7 80 20Z',
    trim: '<path d="M43 20 59 21 74 42H59Z M64 21h5l15 21h-5Z" fill="#009caa"/><path d="M83 21v19m-73-21L5 12h17" fill="none" stroke="#556069" stroke-width="2"/>',
    paint: '#eef0f1', rim: '#c5ccd0',
  },
  interceptor: {
    body: 'M4 32 4 18 33 18 58 6H91L119 20 166 23 177 28 178 43 6 43Z',
    glass: 'M47 18 61 9 91 9 112 20 77 20 75 9 72 9 72 19Z',
    trim: '<path d="M56 38H123M7 30h10m99-9 50 3" stroke="#ecc48c" stroke-width="2"/>',
    paint: '#345c80', rim: '#d7a261',
  },
};

export function profile(id: CarId): SVGSVGElement {
  const { body, glass, trim, paint, rim } = profiles[id];
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 182 56');
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = `
    <defs>
      <linearGradient id="finish-${id}" x2="0" y2="1">
        <stop stop-color="#fff"/><stop offset=".22" stop-color="${paint}"/>
        <stop offset=".46" stop-color="${paint}"/><stop offset=".75" stop-color="#101720"/>
        <stop offset="1" stop-color="${paint}"/>
      </linearGradient>
      <g id="wheel-${id}">
        <circle r="15" fill="#0a0b0e"/><circle r="11" fill="#18202a" stroke="${rim}" stroke-width="1.6"/>
        <path stroke="${rim}" stroke-width="1.4" d="M0-10v20M-10 0h20M-7-7 7 7M-7 7 7-7"/>
      </g>
    </defs>
    <path d="${body}" fill="url(#finish-${id})" stroke="#eef5ff" stroke-opacity=".64"/>
    <path d="${glass}" fill="#0e151e" stroke="#adbdc7" stroke-width=".7"/>
    <path d="M9 23 161 27" stroke="white" stroke-opacity=".48"/>
    ${trim}
    <path fill="#ff5967" d="M5 24h13l-5 4H5Z"/><path fill="#f5ffff" d="M156 28h17l3 4h-11Z"/>
    <use href="#wheel-${id}" x="35" y="39"/><use href="#wheel-${id}" x="144" y="39"/>`;
  return svg;
}
