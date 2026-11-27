const IDOLS = (() => {
  const INK = '#151516';
  const EYE = '#f1efe9';
  const sw = (w = 2.5) => `stroke="${INK}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"`;

  const eyes = (y = 26, rx = 4.2, ry = 5) => `
    <ellipse cx="18" cy="${y}" rx="${rx}" ry="${ry}" fill="${EYE}" ${sw(2)}/>
    <ellipse cx="30" cy="${y}" rx="${rx}" ry="${ry}" fill="${EYE}" ${sw(2)}/>
    <path d="M${18 - rx} ${y + 2.5}c2 2.6 ${rx * 2 - 2} 2.6 ${rx * 2 - 0.4} 0M${30 - rx} ${y + 2.5}c2 2.6 ${rx * 2 - 2} 2.6 ${rx * 2 - 0.4} 0" fill="none" ${sw(2)}/>`;

  const mouth = (y = 38) => `<ellipse cx="24" cy="${y}" rx="2.4" ry="3" fill="${INK}"/>`;
  const head = (skin, extra = '') => `<ellipse cx="24" cy="26" rx="15" ry="16" fill="${skin}" ${sw()}/>${extra}`;

  const faces = [
    {
      name: 'Astronaut',
      svg: `<ellipse cx="24" cy="25" rx="20" ry="21" fill="rgba(241,230,200,.3)" ${sw(3)}/>
        ${head('#b9b8b4')}
        <path d="M10 18c3-8 12-12 20-10" fill="none" stroke="${EYE}" stroke-width="3" stroke-linecap="round"/>
        ${eyes()}${mouth()}`,
    },
    {
      name: 'Baldy',
      svg: `${head('#c9c5bb')}
        <path d="M24 10c-1-4 2-6 4-5M20 11c-2-3 0-6 2-6" fill="none" ${sw(2)}/>
        ${eyes()}${mouth()}`,
    },
    {
      name: 'Beanie',
      svg: `${head('#a39e92')}
        <path d="M9 21c0-10 6-15 15-15s15 5 15 15z" fill="#6f6f73" ${sw()}/>
        <path d="M9 21h30" fill="none" ${sw(4)}/>
        <circle cx="24" cy="5" r="3.2" fill="${EYE}" ${sw(2)}/>
        ${eyes(29)}${mouth(40)}`,
    },
    {
      name: 'Cat',
      svg: `<path d="M10 18L8 4l11 8zM38 18l2-14-11 8z" fill="#b9b8b4" ${sw()}/>
        ${head('#b9b8b4')}
        <path d="M2 30l9 2M2 36l9-2M46 30l-9 2M46 36l-9-2" fill="none" ${sw(1.8)}/>
        ${eyes()}
        <path d="M21.5 36l2.5 2.6 2.5-2.6z" fill="${INK}" ${sw(1.5)}/>`,
    },
    {
      name: 'Alien',
      svg: `<path d="M24 8V3" fill="none" ${sw(2)}/><circle cx="24" cy="3.5" r="2.6" fill="${INK}"/>
        <ellipse cx="24" cy="27" rx="14" ry="17" fill="#a39e92" ${sw()}/>
        ${eyes(26, 5, 6.4)}
        <path d="M20 39c2.5 2 5.5 2 8 0" fill="none" ${sw(2)}/>`,
    },
    {
      name: 'Ghost',
      svg: `<path d="M8 42V22C8 12 15 6 24 6s16 6 16 16v20l-5-4-5 4-6-4-6 4-5-4z" fill="#e6e3dc" ${sw()}/>
        <ellipse cx="18" cy="23" rx="3.6" ry="5" fill="${INK}"/>
        <ellipse cx="30" cy="23" rx="3.6" ry="5" fill="${INK}"/>
        <ellipse cx="24" cy="33" rx="3" ry="3.6" fill="${INK}"/>`,
    },
    {
      name: 'Robot',
      svg: `<path d="M24 9V3" fill="none" ${sw(2)}/><circle cx="24" cy="3.5" r="2.4" fill="${EYE}" ${sw(1.8)}/>
        <rect x="8" y="10" width="32" height="30" rx="6" fill="#8d8c89" ${sw()}/>
        <circle cx="17" cy="22" r="5" fill="${EYE}" ${sw(2)}/><circle cx="31" cy="22" r="5" fill="${EYE}" ${sw(2)}/>
        <circle cx="17" cy="23" r="1.8" fill="${INK}"/><circle cx="31" cy="23" r="1.8" fill="${INK}"/>
        <path d="M15 34h18M18 31v6M24 31v6M30 31v6" fill="none" ${sw(1.8)}/>`,
    },
    {
      name: 'Spiky',
      svg: `${head('#c9c5bb')}
        <path d="M9 22L8 8l7 7 3-11 6 10 6-10 3 11 7-7-1 14c-4-5-9-8-15-8s-11 3-15 8z" fill="${INK}" ${sw(2)}/>
        ${eyes(29)}${mouth(40)}`,
    },
  ];

  return faces.map(f => ({
    name: f.name,
    svg: `<svg viewBox="0 0 48 48" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">${f.svg}</svg>`,
  }));
})();
