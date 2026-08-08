import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import {
  createClassicFoldBoat,
  createCutterBoat,
  createGalleonBoat,
  createFlagSymbolTexture,
} from './Assets.js';
import { assetUrl } from './assetUrl.js';

/**
 * Meshy wood toy boats (from refs in public/models/refs/boats/):
 * - standard: simple wood sail (red main + blue jib)
 * - cutter:   single-sail minimalist
 * - pirate:   two-mast schooner
 * - yacht:    DEE red/white variation
 */

const BOAT_URLS = {
  standard: assetUrl('models/boat-simple-wood.glb'),
  cutter: assetUrl('models/boat-single-sail.glb'),
  pirate: assetUrl('models/boat-schooner.glb'),
  yacht: assetUrl('models/boat-dee-yacht.glb'),
};

const TARGET_LENGTH = {
  standard: 5.5,
  cutter: 5.2,
  pirate: 6.6,
  yacht: 5.8,
};

/** Extra sink after grounding (keel below water plane). Positive = lower hull into water. */
const WATERLINE_SINK = {
  standard: 1.15, // bulb keel sits below waterline
  cutter: 0.2,
  pirate: 0.05, // schooner — was sitting too deep
  yacht: 0.55, // DEE yacht — nudge hull into the water
};

const DEFAULT_SAIL = '#f4efe4';
const _hsl = { h: 0, s: 0, l: 0 };

const cache = new Map();

function loadTemplate(url) {
  if (cache.has(url)) return cache.get(url);

  const promise = new Promise((resolve) => {
    const loader = new GLTFLoader();
    loader.load(
      url,
      (gltf) => resolve(gltf.scene),
      undefined,
      (err) => {
        console.warn('Boat model failed to load:', url, err);
        resolve(null);
      },
    );
  });

  cache.set(url, promise);
  return promise;
}

function meshBounds(root) {
  const box = new THREE.Box3();
  let found = false;
  root.traverse((child) => {
    if (child.isMesh) {
      box.expandByObject(child);
      found = true;
    }
  });
  if (!found) box.setFromObject(root);
  return box;
}

function normalizeBoat(model, boatType) {
  model.traverse((child) => {
    if (child.isMesh) {
      child.castShadow = true;
      child.receiveShadow = true;
    }
  });

  const box = meshBounds(model);
  const size = box.getSize(new THREE.Vector3());
  const longest = Math.max(size.x, size.z, 0.001);
  model.scale.setScalar(TARGET_LENGTH[boatType] / longest);
  model.updateMatrixWorld(true);

  const grounded = meshBounds(model);
  const center = grounded.getCenter(new THREE.Vector3());
  model.position.x -= center.x;
  model.position.z -= center.z;
  // Ground to mesh bottom, then sink so the hull (not keel tip) meets the water
  model.position.y -= grounded.min.y + (WATERLINE_SINK[boatType] ?? 0);
  return model;
}

const _pix = new THREE.Color();
const _hullTint = new THREE.Color();
const _sailTint = new THREE.Color();

/** Classify a baked albedo pixel as sail cloth vs wood / hull. */
function isSailPixel(r, g, b) {
  _pix.setRGB(r, g, b);
  _pix.getHSL(_hsl);
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  // Light / white / cream canvas
  if (lum > 0.55 && _hsl.s < 0.38) return true;
  if (lum > 0.72) return true;
  // Cool painted sails (blue / cyan / green / purple) — never wood
  if (_hsl.h > 0.28 && _hsl.h < 0.9 && _hsl.s > 0.18 && lum > 0.12) return true;
  // Red / magenta sails (hue near 0). Wood sits ~0.06–0.11 (orange-brown).
  if ((_hsl.h < 0.035 || _hsl.h > 0.92) && _hsl.s > 0.28 && lum > 0.14) return true;
  // Very punchy non-wood accents
  if (_hsl.s > 0.68 && lum > 0.22 && !(_hsl.h > 0.05 && _hsl.h < 0.12)) return true;
  return false;
}

/**
 * Meshy boats are a single mesh + one white material with a baked albedo.
 * Recolor hull vs sail in the texture so both pickers actually work.
 */
function paintAlbedoMap(sourceMap, hullHex, sailHex) {
  const img = sourceMap?.image;
  if (!img || !(img.width > 0) || !(img.height > 0)) return null;

  const w = img.width;
  const h = img.height;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(img, 0, 0);
  let imageData;
  try {
    imageData = ctx.getImageData(0, 0, w, h);
  } catch (_) {
    return null;
  }

  _hullTint.setStyle(hullHex);
  _sailTint.setStyle(sailHex);
  const d = imageData.data;
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] < 8) continue;
    const r = d[i] / 255;
    const g = d[i + 1] / 255;
    const b = d[i + 2] / 255;
    const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const sailPix = isSailPixel(r, g, b);
    const tint = sailPix ? _sailTint : _hullTint;
    // Dark baked wood reads as near-black if we only multiply by lum — lift hull
    // so picker colors stay obvious in menu cards and in-game.
    const lit = sailPix
      ? 0.16 + 0.95 * lum
      : 0.42 + 0.78 * Math.pow(Math.max(lum, 0.02), 0.55);
    d[i] = Math.min(255, Math.round(tint.r * lit * 255));
    d[i + 1] = Math.min(255, Math.round(tint.g * lit * 255));
    d[i + 2] = Math.min(255, Math.round(tint.b * lit * 255));
  }
  ctx.putImageData(imageData, 0, 0);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = sourceMap.colorSpace;
  tex.flipY = sourceMap.flipY;
  tex.wrapS = sourceMap.wrapS;
  tex.wrapT = sourceMap.wrapT;
  tex.magFilter = sourceMap.magFilter;
  tex.minFilter = sourceMap.minFilter;
  tex.needsUpdate = true;
  return tex;
}

function tintMaterial(mat, hullHex, sailHex) {
  if (!mat?.color) return mat;
  const next = mat.clone();
  next.userData = { ...(next.userData || {}), ownsMaterial: true };

  const painted = mat.map ? paintAlbedoMap(mat.map, hullHex, sailHex) : null;
  if (painted) {
    next.map = painted;
    next.userData.ownsMap = true;
    // Tint is baked into the map — keep color factor white.
    next.color.setHex(0xffffff);
  } else {
    // No usable map (or procedural): whole mesh gets hull (most mass is hull).
    const name = `${mat.name || ''}`.toLowerCase();
    const sailNamed = /sail|jib|canvas|cloth|spinnaker|genoa/.test(name);
    next.color.setStyle(sailNamed ? sailHex : hullHex);
  }

  if ('roughness' in next) next.roughness = Math.max(0.55, next.roughness ?? 0.8);
  if ('metalness' in next) next.metalness = Math.min(0.08, next.metalness ?? 0);
  return next;
}

/** Recolor hull wood vs sail cloth on a Meshy boat root. */
function applyBoatPaint(root, hullColor, sailColor) {
  const hull = hullColor || '#c4a574';
  const sail = sailColor || DEFAULT_SAIL;
  root.traverse((child) => {
    if (!child.isMesh || !child.material) return;
    try {
      const name = `${child.name || ''}`.toLowerCase();
      const sailNamed = /sail|jib|canvas|cloth|spinnaker|genoa/.test(name);
      const isArray = Array.isArray(child.material);
      const mats = isArray ? child.material : [child.material];
      // Named sail meshes (procedural / future multi-mesh) — solid sail tint.
      const nextMats = mats.map((mat) =>
        sailNamed ? tintMaterial(mat, sail, sail) : tintMaterial(mat, hull, sail),
      );
      child.material = isArray ? nextMats : nextMats[0];
    } catch (_) {
      /* keep original material */
    }
  });
}

function proceduralFallback(boatType, hullColor, flagColor, flagSymbol, sailColor) {
  if (boatType === 'cutter') return createCutterBoat(hullColor, flagColor, flagSymbol, sailColor);
  if (boatType === 'pirate') return createGalleonBoat(hullColor, flagColor, flagSymbol, sailColor);
  return createClassicFoldBoat(hullColor, flagColor, flagSymbol, sailColor);
}

/**
 * Async factory for wood boat meshes. Falls back to procedural if GLB fails.
 */
export async function createWoodBoat(
  boatType,
  hullColor,
  flagColor,
  flagSymbol = 'star',
  sailColor = DEFAULT_SAIL,
) {
  const type = BOAT_URLS[boatType] ? boatType : 'standard';

  try {
    const template = await loadTemplate(BOAT_URLS[type]);
    if (!template) {
      return proceduralFallback(type, hullColor, flagColor, flagSymbol, sailColor);
    }

    const group = new THREE.Group();
    group.name = `WoodBoat_${type}`;

    const model = template.clone(true);
    normalizeBoat(model, type);
    applyBoatPaint(model, hullColor, sailColor);
    group.add(model);

    const mastTipY = TARGET_LENGTH[type] * 0.55;
    const flagPivot = new THREE.Group();
    flagPivot.name = 'BoatFlag';
    flagPivot.position.set(0.05, mastTipY, 0);
    const flagMap = createFlagSymbolTexture(flagColor, flagSymbol, 128);
    const flagMat = new THREE.MeshStandardMaterial({
      map: flagMap,
      color: 0xffffff,
      roughness: 0.85,
      side: THREE.DoubleSide,
    });
    flagMat.userData.ownsMaterial = true;
    flagMat.userData.ownsMap = true;
    const flag = new THREE.Mesh(new THREE.PlaneGeometry(0.55, 0.35), flagMat);
    flag.userData.ownsGeometry = true;
    // Hoist at pivot; cloth extends in +X so local yaw can stream downwind
    flag.position.set(0.275, 0, 0);
    flag.castShadow = true;
    flagPivot.add(flag);
    group.add(flagPivot);
    group.userData.boatFlag = flagPivot;

    return group;
  } catch (err) {
    console.warn('createWoodBoat failed, using procedural fallback:', err);
    return proceduralFallback(type, hullColor, flagColor, flagSymbol, sailColor);
  }
}

Object.values(BOAT_URLS).forEach((url) => loadTemplate(url));
