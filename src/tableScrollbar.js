(() => {
  const panels = document.querySelector('.tab-panels');
  if (!panels) return;

  const bars = new Map();
  let tables = new Set();
  let frame = 0;
  const resizeObserver = new ResizeObserver(schedule);

  function schedule() {
    if (!frame) frame = requestAnimationFrame(update);
  }

  function createBar(scroller) {
    const bar = document.createElement('div');
    const track = document.createElement('div');
    bar.className = 'table-scrollbar';
    bar.tabIndex = 0;
    bar.setAttribute('role', 'region');
    bar.setAttribute('aria-label', 'Défilement horizontal du tableau');
    bar.append(track);
    const control = { bar, track, mirroredLeft: 0 };
    bar.addEventListener('scroll', () => {
      if (bar.scrollLeft !== control.mirroredLeft) scroller.scrollLeft = bar.scrollLeft;
    }, { passive: true });
    document.body.append(bar);
    return control;
  }

  function mirrorScroll(scroller, control) {
    control.bar.scrollLeft = scroller.scrollLeft;
    control.mirroredLeft = control.bar.scrollLeft;
  }

  function update() {
    frame = 0;
    const visibleBars = new Set();
    for (const table of tables) {
      const bounds = table.getBoundingClientRect();
      if (!bounds.height) continue;

      let scroller;
      let left = 0;
      let right = document.documentElement.clientWidth;
      let top = 0;
      let bottom = document.documentElement.clientHeight;
      let outerBottom = bottom;
      let scrollbarBottom;
      for (let parent = table.parentElement; parent && panels.contains(parent); parent = parent.parentElement) {
        const { overflowX, overflowY } = getComputedStyle(parent);
        if (overflowX === 'visible' && overflowY === 'visible') continue;
        const rect = parent.getBoundingClientRect();
        const x = rect.left + parent.clientLeft;
        const y = rect.top + parent.clientTop;
        if (!scroller && /^(auto|scroll)$/.test(overflowX) && parent.scrollWidth > parent.clientWidth) {
          scroller = parent;
          scrollbarBottom = rect.bottom;
        }
        if (overflowX !== 'visible') {
          left = Math.max(left, x);
          right = Math.min(right, x + parent.clientWidth);
        }
        if (overflowY !== 'visible') {
          top = Math.max(top, y);
          bottom = Math.min(bottom, y + parent.clientHeight);
          if (scroller && parent !== scroller) outerBottom = Math.min(outerBottom, y + parent.clientHeight);
        }
      }

      const width = Math.floor(right - left);
      // Show the extra scrollbar only while the table extends past the visible area.
      if (!scroller || visibleBars.has(scroller) || width <= 0 ||
          scrollbarBottom <= outerBottom + 1 || bounds.bottom <= bottom ||
          bottom - Math.max(top, bounds.top) < 32) continue;

      visibleBars.add(scroller);
      const control = bars.get(scroller) || createBar(scroller);
      const { bar, track } = control;
      bars.set(scroller, control);
      bar.style.left = `${left}px`;
      bar.style.bottom = `${document.documentElement.clientHeight - bottom}px`;
      bar.style.width = `${width}px`;
      track.style.width = `${width + scroller.scrollWidth - scroller.clientWidth}px`;
      mirrorScroll(scroller, control);
    }

    for (const [scroller, { bar }] of bars) {
      if (visibleBars.has(scroller)) continue;
      bar.remove();
      bars.delete(scroller);
    }
  }

  function observeTables() {
    const currentTables = new Set(panels.querySelectorAll('table:not(table table)'));
    for (const table of tables) {
      if (!currentTables.has(table)) resizeObserver.unobserve(table);
    }
    for (const table of currentTables) {
      if (!tables.has(table)) resizeObserver.observe(table);
    }
    tables = currentTables;
    schedule();
  }

  resizeObserver.observe(panels);
  new MutationObserver(observeTables).observe(panels, { childList: true, subtree: true });
  window.addEventListener('resize', schedule);
  window.addEventListener('scroll', event => {
    const control = bars.get(event.target);
    if (control) mirrorScroll(event.target, control);
    schedule();
  }, { capture: true, passive: true });
  observeTables();
})();
