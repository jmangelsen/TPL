import assert from 'node:assert/strict';
import { test } from 'node:test';
import { labelBox } from '../map/labelCollision.ts';
import { placeNoteAnchor } from '../map/labels.ts';
import {
  FAR_SCREEN_FRACTION,
  SAME_NAME_ARTERIAL_PX,
  SAME_NAME_SECONDARY_PX,
  cssLabelSize,
  groundToScreen,
  streetLabelPoints,
  type StreetBlock,
  type StreetRoad,
  type StreetView,
} from './streetLabels.ts';

const LAT = 40.1672;
const LNG = -105.1015;

function at(east: number, north: number): [number, number] {
  return [
    LNG + east / (111320 * Math.cos((LAT * Math.PI) / 180)),
    LAT + north / 110540,
  ];
}

function block(east: number, north: number, width: number, depth: number, heightM: number): StreetBlock {
  return {
    heightM,
    ring: [
      at(east, north),
      at(east + width, north),
      at(east + width, north + depth),
      at(east, north + depth),
    ],
  };
}

test('a street between buildings keeps a label in the gap and lifts it over the roofs', () => {
  const roads: StreetRoad[] = [{
    name: 'Emery Street',
    line: [at(0, 6), at(0, 160)],
  }];
  const blocks = [
    block(-24, 0, 16, 22, 18),
    block(8, 0, 16, 22, 11),
  ];
  const labels = streetLabelPoints(roads, blocks);
  assert.ok(labels.length >= 1);
  assert.equal(labels[0].text, 'Emery Street');
  assert.ok(labels[0].liftM >= 18 + 2, `lift ${labels[0].liftM}`);
  assert.ok(labels[0].liftM <= 28);
});

test('an open street stays just above the road', () => {
  const labels = streetLabelPoints([{
    name: 'Hover Street',
    line: [at(0, 0), at(0, 200)],
  }], []);
  assert.ok(labels.length >= 1);
  assert.ok(labels.every((label) => label.liftM === 4));
});

const pitched: StreetView = {
  centerLng: LNG,
  centerLat: LAT,
  zoom: 15.2,
  pitch: 68,
  bearing: 0,
  width: 1100,
  height: 800,
};

test('the same street from two tiles is one label, at a fixed size', () => {
  const roads: StreetRoad[] = [
    { name: 'Whitehall Drive', kind: 'residential', line: [at(0, 10), at(180, 10)] },
    { name: 'Whitehall Drive', kind: 'residential', line: [at(2, 18), at(180, 18)] },
    { name: 'Red Oak Drive', kind: 'residential', line: [at(0, 40), at(160, 40)] },
    { name: 'Red Oak Drive', kind: 'residential', line: [at(1, 48), at(160, 48)] },
  ];
  const labels = streetLabelPoints(roads, [], pitched);
  assert.equal(labels.filter((label) => label.text === 'Whitehall Drive').length, 1);
  assert.equal(labels.filter((label) => label.text === 'Red Oak Drive').length, 1);
  assert.ok(labels.every((label) => label.sizePx === 13));
});

test('adjacent street names cannot share the same screen box', () => {
  const labels = streetLabelPoints([
    { name: 'East 5th Avenue', kind: 'residential', line: [at(-80, 20), at(220, 20)] },
    { name: 'Ashley Street', kind: 'residential', line: [at(-80, 48), at(220, 48)] },
    { name: 'Marshall Place', kind: 'residential', line: [at(-80, 76), at(220, 76)] },
    { name: 'Kensington Drive', kind: 'residential', line: [at(-80, 104), at(220, 104)] },
  ], [], pitched);
  assert.ok(labels.length >= 1 && labels.length <= 2);
  const names = new Set(labels.map((label) => label.text));
  assert.equal(names.size, labels.length);
});

test('a long minor road keeps one label, and the horizon stays clear of minor names', () => {
  const near: StreetRoad[] = [];
  for (let i = 0; i < 5; i++) {
    const north = 30 + i * 140;
    near.push({ name: 'Cedarwood Drive', kind: 'residential', line: [at(0, north), at(120, north)] });
  }
  const far: StreetRoad[] = [];
  for (let i = 0; i < 30; i++) {
    far.push({
      name: `Court ${i}`,
      kind: 'service',
      line: [at(-40 + (i % 6) * 30, 1800 + Math.floor(i / 6) * 40), at(80, 1800 + Math.floor(i / 6) * 40)],
    });
  }
  const labels = streetLabelPoints([...near, ...far], [], pitched);
  assert.equal(labels.filter((label) => label.text === 'Cedarwood Drive').length, 1);
  assert.equal(labels.filter((label) => label.text.startsWith('Court')).length, 0);
});

test('an arterial inside the near view stays, and the far third drops even a primary', () => {
  const labels = streetLabelPoints([
    { name: 'East 17th Avenue', kind: 'primary', line: [at(-200, 280), at(400, 280)] },
    { name: 'Pace Street', kind: 'residential', line: [at(-40, 900), at(80, 900)] },
    { name: 'Hover Street', kind: 'primary', line: [at(-80, 1600), at(80, 1600)] },
  ], [], pitched);
  assert.equal(labels.filter((label) => label.text === 'East 17th Avenue').length, 1);
  assert.equal(labels.filter((label) => label.text === 'Pace Street').length, 0);
  assert.equal(labels.filter((label) => label.text === 'Hover Street').length, 0);
  assert.ok(labels.every((label) => label.sizePx >= 12 && label.sizePx <= 13));
});

test('a buffer-sized iPhone canvas is measured in CSS pixels', () => {
  const styled = cssLabelSize(390, 844, 1170, 2532);
  assert.equal(styled.width, 390);
  assert.equal(styled.height, 844);
  const unstyled = cssLabelSize(1170, 2532, 1170, 2532);
  assert.ok(Math.abs(unstyled.width - 390) < 1, `width ${unstyled.width}`);
  assert.ok(Math.abs(unstyled.height - 844) < 1, `height ${unstyled.height}`);
  const desktop = cssLabelSize(1440, 900, 1440, 900);
  assert.equal(desktop.width, 1440);
  assert.equal(desktop.height, 900);
});

test('parallel downtown names do not share a row on a phone', () => {
  const phone: StreetView = {
    centerLng: LNG,
    centerLat: LAT,
    zoom: 15.6,
    pitch: 68,
    bearing: 270,
    width: 390,
    height: 640,
  };
  const names = ['Pratt Street', 'South Pratt Parkway', 'Terry Street', '2nd Avenue', 'Main Street'];
  const roads: StreetRoad[] = names.map((name, i) => ({
    name,
    kind: 'residential',
    line: [at(-250, 20 + i * 42), at(250, 20 + i * 42)],
  }));
  const boxAt = (text: string, lng: number, lat: number) => {
    const screen = groundToScreen(lng, lat, phone);
    assert.ok(screen);
    const width = Math.max(48, text.length * 13 * 0.62) + 56;
    const height = 13 + 36;
    return {
      x: screen.x,
      y: screen.y,
      left: screen.x - width / 2,
      right: screen.x + width / 2,
      top: screen.y - height / 2,
      bottom: screen.y + height / 2,
    };
  };
  const hits = (a: { left: number; right: number; top: number; bottom: number }, b: typeof a) =>
    a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
  const anchors = names.map((name, i) => boxAt(name, at(0, 20 + i * 42)[0], at(0, 20 + i * 42)[1]));
  const anchorYs = anchors.map((box) => box.y);
  assert.ok(Math.max(...anchorYs) - Math.min(...anchorYs) < 8, 'these streets project into one screen row');
  assert.equal(hits(anchors[0], anchors[1]), true, 'the raw band overlaps before collision');
  const labels = streetLabelPoints(roads, [], phone);
  const placed = labels.map((label) => boxAt(label.text, label.lng, label.lat));
  for (let i = 0; i < placed.length; i++) {
    for (let j = i + 1; j < placed.length; j++) {
      assert.equal(hits(placed[i], placed[j]), false, `${labels[i].text} overlaps ${labels[j].text}`);
    }
  }
  const placedYs = placed.map((box) => box.y);
  assert.ok(Math.max(...placedYs) - Math.min(...placedYs) > 40, 'collision moved names out of the one row');
});

test('Pace Street is one label even when the way is tagged secondary', () => {
  const labels = streetLabelPoints([
    { name: 'Pace Street', kind: 'secondary', line: [at(-300, 20), at(300, 20)] },
    { name: 'Pace Street', kind: 'secondary', line: [at(-280, 70), at(280, 70)] },
    { name: 'East 17th Avenue', kind: 'primary', line: [at(-300, 400), at(300, 400)] },
  ], [], pitched);
  assert.equal(labels.filter((label) => label.text === 'Pace Street').length, 1);
});

test('Terry Substation chip wins and 1st Avenue yields', () => {
  const ground = { x: 420, y: 300 };
  const chip = placeNoteAnchor(ground.x, ground.y, 12);
  const blocked = [labelBox(chip.x, chip.y, 'Terry Substation', 12)];
  const labels = streetLabelPoints([
    { name: '1st Avenue', kind: 'residential', line: [at(-40, 0), at(40, 0)] },
    { name: 'Main Street', kind: 'primary', line: [at(-400, 500), at(400, 500)] },
  ], [], pitched, blocked, (_lng, lat) => {
    const north = (lat - LAT) * 110540;
    return north > 200 ? { x: 200, y: 420 } : { x: chip.x, y: chip.y };
  });
  assert.equal(labels.some((label) => label.text === '1st Avenue'), false);
  assert.equal(labels.some((label) => label.text === 'Main Street'), true);
});

test('names that share one screen point cannot stack into Whitehall Drive Street', () => {
  const labels = streetLabelPoints([
    { name: 'Whitehall Drive', kind: 'residential', line: [at(0, 12), at(90, 12)] },
    { name: 'Pace Street', kind: 'secondary', line: [at(0, 40), at(90, 40)] },
    { name: 'Signature Court', kind: 'residential', line: [at(0, 68), at(90, 68)] },
    { name: 'Clarendon Drive', kind: 'residential', line: [at(0, 96), at(90, 96)] },
  ], [], pitched, [], () => ({ x: 220, y: 280 }));
  assert.equal(labels.length, 1);
});

test('one arterial name across the view, even when the copies are far apart on screen', () => {
  assert.equal(SAME_NAME_SECONDARY_PX, 250);
  assert.equal(SAME_NAME_ARTERIAL_PX, 400);
  assert.ok(FAR_SCREEN_FRACTION >= 0.3 && FAR_SCREEN_FRACTION <= 0.4);
  const labels = streetLabelPoints([
    { name: 'East Ken Pratt Boulevard', kind: 'primary', line: [at(-80, 40), at(80, 40)] },
    { name: 'East Ken Pratt Boulevard', kind: 'primary', line: [at(420, 40), at(580, 40)] },
    { name: 'East 3rd Avenue', kind: 'secondary', line: [at(-40, 90), at(40, 90)] },
    { name: 'East 3rd Avenue', kind: 'secondary', line: [at(300, 90), at(420, 90)] },
  ], [], pitched, [], (lng) => {
    const east = (lng - LNG) * 111320 * Math.cos((LAT * Math.PI) / 180);
    return { x: 200 + east, y: 500 };
  });
  assert.equal(labels.filter((label) => label.text === 'East Ken Pratt Boulevard').length, 1);
  assert.equal(labels.filter((label) => label.text === 'East 3rd Avenue').length, 1);
});

test('a pitched phone drops street names in the far third and lets the major road win', () => {
  const phone: StreetView = {
    centerLng: LNG,
    centerLat: LAT,
    zoom: 13.4,
    pitch: 70,
    bearing: 270,
    width: 390,
    height: 844,
  };
  const labels = streetLabelPoints([
    { name: 'Alley', kind: 'service', line: [at(-20, 10), at(20, 10)] },
    { name: 'Ken Pratt Boulevard', kind: 'primary', line: [at(-20, 12), at(20, 12)] },
    { name: '1st Avenue', kind: 'primary', line: [at(-40, 30), at(40, 30)] },
    { name: 'Main Street', kind: 'primary', line: [at(-30, 16), at(30, 16)] },
  ], [], phone, [], (_lng, lat) => {
    const north = (lat - LAT) * 110540;
    if (north > 24) return { x: 180, y: 40 };
    if (north > 14) return { x: 180, y: 560 };
    return { x: 180, y: 560 };
  });
  assert.equal(labels.some((label) => label.text === '1st Avenue'), false);
  assert.equal(labels.filter((label) => label.text === 'Ken Pratt Boulevard').length, 1);
  assert.equal(labels.some((label) => label.text === 'Alley'), false);
  assert.equal(labels.some((label) => label.text === 'Main Street'), false);
});

test('a road buried in a footprint gets no label', () => {
  const labels = streetLabelPoints([{
    name: 'Main Street',
    line: [at(10, 4), at(10, 26)],
  }], [block(0, 0, 40, 30, 12)]);
  assert.equal(labels.length, 0);
});
