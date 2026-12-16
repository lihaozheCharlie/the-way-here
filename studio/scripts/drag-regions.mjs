// A window-drag region takes real mouse clicks and hands them to the window, while scripted
// clicks still land, so a script cannot feel it. Read the regions instead: each drag layer
// adds to them and each no-drag layer removes, in document order.

/** @returns {Promise<{ stuck: string[], cornerDraggable: boolean }>} stuck names the controls whose centre sits in a drag region. */
export async function dragRegionFindings(page) {
  return page.evaluate(() => {
    const layers = [...document.querySelectorAll('*')].flatMap(element => {
      const region = getComputedStyle(element).webkitAppRegion;
      if (region !== 'drag' && region !== 'no-drag') return [];
      const { x, y, width, height } = element.getBoundingClientRect();
      return width && height ? [{ region, box: { x, y, width, height } }] : [];
    });
    const inside = (point, box) => point.x >= box.x && point.x < box.x + box.width && point.y >= box.y && point.y < box.y + box.height;
    const draggable = point => { let last; for (const layer of layers) if (inside(point, layer.box)) last = layer; return last?.region === 'drag'; };
    const stuck = [];
    for (const element of document.querySelectorAll('button, a[href], input, select, textarea, [role="button"]')) {
      const box = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      if (!box.width || !box.height || style.visibility === 'hidden' || style.pointerEvents === 'none') continue;
      const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      if (point.x < 0 || point.y < 0 || point.x >= innerWidth || point.y >= innerHeight) continue;
      if (draggable(point)) stuck.push(element.getAttribute('aria-label') || element.textContent.trim().slice(0, 20) || element.tagName);
    }
    return { stuck, cornerDraggable: draggable({ x: 1, y: 1 }) };
  });
}

export async function expectControlsReachable(page) {
  const { stuck, cornerDraggable } = await dragRegionFindings(page);
  if (stuck.length) throw new Error(`Controls inside window-drag regions: ${stuck.join(' | ')}`);
  if (!cornerDraggable) throw new Error('No desk left to drag the window by');
}
