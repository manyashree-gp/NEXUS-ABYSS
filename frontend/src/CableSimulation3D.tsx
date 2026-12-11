import { useMemo, useRef, useState, useEffect } from "react";
import { Canvas, useFrame } from "@react-three/fiber";
import { OrbitControls, Text } from "@react-three/drei";
import * as THREE from "three";
import type { Assessment } from "./App";

interface Props {
  selectedEarthquake: Assessment | null;
}

interface CableProps {
  broken: boolean;
  earthquakeId: number;
  magnitude: number;
  intensity: number;
  riskScore: number;
  riskCategory: string;
  active: boolean;
}

// Epicenter coordinate in world space:
// X = 0 (aligned with central rift), Y = -0.4 (seabed surface), Z = 1.2 (slightly in front of the cable at Z = 0)
const EPICENTER_WORLD = { x: 0, y: -0.4, z: 1.2 };
const NOMINAL_SEA_LEVEL = 3.2;

/**
 * Procedural seabed with enhanced bathymetric relief, realistic vertex-depth coloration,
 * central tectonic fault rift, sediment striations, and dual P-wave & S-wave displacement.
 */
function Seabed({
  active,
  intensity,
  earthquakeId,
  riskScore,
}: {
  active: boolean;
  intensity: number;
  earthquakeId: number;
  riskScore: number;
}) {
  const seabedMesh = useRef<THREE.Mesh>(null);
  const faultMesh = useRef<THREE.Mesh>(null);
  const animStartTime = useRef<number | null>(null);
  const prevEarthquakeId = useRef<number>(earthquakeId);

  // Generate high-resolution bathymetric terrain with realistic vertex coloring
  const { geometry, basePositions } = useMemo(() => {
    const geo = new THREE.PlaneGeometry(36, 26, 96, 72);
    const positions = geo.attributes.position;
    const count = positions.count;
    const base = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);

    // Color palette for depth graduation:
    // Deep Trench: Abyssal Navy-Indigo
    const deepColor = new THREE.Color("#031724");
    // Mid Slope: Oceanic Navy-Teal
    const midColor = new THREE.Color("#0a3140");
    // Ridge Crest: Silt Bedrock
    const ridgeColor = new THREE.Color("#1a5263");
    // Continental Shelf Highlight
    const shelfColor = new THREE.Color("#25697d");

    for (let i = 0; i < count; i++) {
      const x = positions.getX(i);
      const y = positions.getY(i);

      // Central abyssal rift trench
      const trench = -1.55 * Math.exp(-(x ** 2) / 3.4);
      const faultRift = -0.55 * Math.exp(-(x ** 2) / 0.35);

      // Flanking continental tectonic ridges
      const ridgeLeft = 1.65 * Math.exp(-((x + 8.0) ** 2 + (y - 2.5) ** 2) / 16);
      const ridgeRight = 1.35 * Math.exp(-((x - 8.5) ** 2 + (y + 3.0) ** 2) / 14);

      // Secondary bathymetric features & organic sediment ripples
      const seamount = 0.85 * Math.exp(-((x + 4.0) ** 2 + (y + 6.5) ** 2) / 9);
      const sediment =
        Math.sin(x * 0.42) * 0.13 +
        Math.cos(y * 0.52) * 0.11 +
        Math.sin(x * 0.28 + y * 0.38) * 0.08;

      const z = trench + faultRift + ridgeLeft + ridgeRight + seamount + sediment;
      positions.setZ(i, z);

      base[i * 3] = x;
      base[i * 3 + 1] = y;
      base[i * 3 + 2] = z;

      // Realistic bathymetric color blending based on elevation
      const tempColor = new THREE.Color();
      if (z < -0.8) {
        const factor = Math.min(1, Math.max(0, (z + 2.1) / 1.3));
        tempColor.lerpColors(deepColor, midColor, factor);
      } else if (z < 0.4) {
        const factor = Math.min(1, Math.max(0, (z + 0.8) / 1.2));
        tempColor.lerpColors(midColor, ridgeColor, factor);
      } else {
        const factor = Math.min(1, Math.max(0, (z - 0.4) / 1.2));
        tempColor.lerpColors(ridgeColor, shelfColor, factor);
      }

      colors[i * 3] = tempColor.r;
      colors[i * 3 + 1] = tempColor.g;
      colors[i * 3 + 2] = tempColor.b;
    }

    geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    geo.computeVertexNormals();
    return { geometry: geo, basePositions: base };
  }, []);

  // Tectonic fault line tube running through the central rift
  const faultGeometry = useMemo(() => {
    const points: THREE.Vector3[] = [];
    for (let i = 0; i <= 60; i++) {
      const y = -12 + (i / 60) * 24;
      const x = 0.35 + Math.sin(y * 0.95) * 0.25;
      const z = -0.55 * Math.exp(-(x ** 2) / 0.22) + 0.06;
      points.push(new THREE.Vector3(x, y, z));
    }

    return new THREE.TubeGeometry(
      new THREE.CatmullRomCurve3(points),
      80,
      0.05,
      8,
      false
    );
  }, []);

  // Geological basalt rock outcroppings clustered along the rift and ridge shoulders
  const rocks = useMemo(
    () =>
      [
        // Rift valley talus & boulders
        [-1.6, -2.5, -0.45, 0.65, 0.8, 0.55],
        [1.8, -1.2, -0.38, 0.72, 0.65, 0.75],
        [-1.4, 3.8, -0.52, 0.85, 0.7, 0.65],
        [1.5, 4.2, -0.4, 0.6, 0.75, 0.55],
        [-0.9, -6.5, -0.6, 0.55, 0.6, 0.5],
        [1.1, 7.8, -0.48, 0.62, 0.55, 0.7],
        // Western continental ridge outcrops
        [-7.5, -3.5, 0.35, 1.05, 0.75, 0.9],
        [-6.0, 5.2, 0.3, 0.92, 0.85, 0.7],
        [-4.5, -7.0, 0.18, 0.75, 0.6, 0.65],
        [-9.5, 2.0, 0.28, 0.8, 0.7, 0.75],
        [-5.2, 1.5, 0.15, 0.65, 0.55, 0.6],
        // Eastern continental ridge outcrops
        [7.2, 4.5, 0.32, 1.0, 0.8, 0.85],
        [8.6, -4.2, 0.38, 1.1, 0.7, 0.95],
        [5.8, 6.8, 0.25, 0.85, 0.75, 0.7],
        [4.2, -6.8, 0.22, 0.78, 0.65, 0.6],
        [9.8, 1.5, 0.26, 0.7, 0.6, 0.65],
        [6.2, -2.0, 0.18, 0.6, 0.55, 0.5],
      ] as [number, number, number, number, number, number][],
    []
  );

  // Sediment contour striation curves
  const sedimentLines = useMemo(() => {
    return [-5.0, -1.5, 2.5, 6.0].map((offset) => {
      const points: THREE.Vector3[] = [];
      for (let i = 0; i <= 40; i++) {
        const x = -16 + (i / 40) * 32;
        const y = offset + Math.sin(x * 0.3) * 0.8;
        const z =
          0.12 +
          Math.sin(x * 0.38) * 0.08 +
          Math.cos(y * 0.48) * 0.07;
        points.push(new THREE.Vector3(x, y, z));
      }

      return new THREE.TubeGeometry(
        new THREE.CatmullRomCurve3(points),
        50,
        0.022,
        6,
        false
      );
    });
  }, []);

  useFrame(({ clock }) => {
    if (!seabedMesh.current) return;

    if (earthquakeId !== prevEarthquakeId.current) {
      prevEarthquakeId.current = earthquakeId;
      animStartTime.current = clock.elapsedTime;
    }

    const posAttr = geometry.attributes.position as THREE.BufferAttribute;
    let waveElapsed = 0;
    let waveFactor = 0;

    if (active && animStartTime.current !== null) {
      waveElapsed = clock.elapsedTime - animStartTime.current;
      waveFactor =
        Math.max(0, 1 - waveElapsed / 8.5) *
        Math.min(1, waveElapsed * 2.0) *
        intensity;
    }

    if (waveFactor > 0.005) {
      const pSpeed = 6.2;
      const sSpeed = 3.6;
      const riskMultiplier = Math.max(0.4, riskScore / 55);

      // Local seabed rotation is [-PI/2, 0, 0]:
      // local X = world X
      // local Y = -world Z -> epicenter in local Y is -EPICENTER_WORLD.z
      const epicenterLocalX = EPICENTER_WORLD.x;
      const epicenterLocalY = -EPICENTER_WORLD.z;

      for (let i = 0; i < posAttr.count; i++) {
        const bx = basePositions[i * 3];
        const by = basePositions[i * 3 + 1];
        const bz = basePositions[i * 3 + 2];

        const dx = bx - epicenterLocalX;
        const dy = by - epicenterLocalY;
        const dist = Math.sqrt(dx * dx + dy * dy);

        // Fast compressional P-wavefront (sharp, rapid displacement)
        const pFront = dist - waveElapsed * pSpeed;
        const pWave =
          Math.sin(dist * 3.6 - waveElapsed * 16) *
          Math.exp(-dist * 0.16) *
          Math.exp(-(pFront * pFront) * 0.35) *
          0.18 *
          waveFactor;

        // Heavier transverse shear S-wavefront (broad, high-displacement undulation)
        const sFront = dist - waveElapsed * sSpeed;
        const sWave =
          Math.sin(dist * 2.2 - waveElapsed * 9.5) *
          Math.exp(-dist * 0.11) *
          Math.exp(-(sFront * sFront) * 0.18) *
          0.36 *
          riskMultiplier *
          waveFactor;

        const microTremor =
          (Math.sin(clock.elapsedTime * 28 + bx * 2) * 0.025 +
            Math.cos(clock.elapsedTime * 32 + by * 2) * 0.02) *
          waveFactor;

        posAttr.setZ(i, bz + pWave + sWave + microTremor);
      }
      posAttr.needsUpdate = true;
      geometry.computeVertexNormals();
    } else if (posAttr.needsUpdate) {
      for (let i = 0; i < posAttr.count; i++) {
        posAttr.setZ(i, basePositions[i * 3 + 2]);
      }
      posAttr.needsUpdate = true;
      geometry.computeVertexNormals();
    }

    if (faultMesh.current) {
      const faultMat = faultMesh.current.material as THREE.MeshBasicMaterial;
      if (waveFactor > 0.05) {
        faultMat.color.setHex(0xff3311);
      } else {
        faultMat.color.setHex(0xd9442a);
      }
    }
  });

  return (
    <group rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.85, 0]}>
      {/* Bathymetric Seabed Mesh with Depth-Graduated Vertex Colors */}
      <mesh ref={seabedMesh} geometry={geometry}>
        <meshStandardMaterial
          vertexColors
          roughness={0.88}
          metalness={0.12}
          side={THREE.DoubleSide}
        />
      </mesh>

      {/* Tectonic Fault Rift Line */}
      <mesh ref={faultMesh} geometry={faultGeometry}>
        <meshBasicMaterial color="#d9442a" />
      </mesh>

      {/* Sediment Strata Striations */}
      {sedimentLines.map((line, index) => (
        <mesh key={`sediment-${index}`} geometry={line}>
          <meshBasicMaterial
            color="#3a6675"
            transparent
            opacity={0.45}
          />
        </mesh>
      ))}

      {/* Realistic Basalt Rock Outcroppings */}
      {rocks.map(([x, y, z, sx, sy, sz], index) => (
        <mesh
          key={`rock-${index}`}
          position={[x, y, z]}
          scale={[sx, sy, sz]}
          rotation={[index * 0.4, index * 0.7, index * 0.2]}
        >
          <dodecahedronGeometry args={[1, 1]} />
          <meshStandardMaterial
            color={index % 2 === 0 ? "#283e47" : "#324d57"}
            roughness={0.94}
            metalness={0.15}
          />
        </mesh>
      ))}
    </group>
  );
}

/**
 * Ocean Water Surface:
 * - Subtle, realistic animated multi-harmonic waves glistening with caustics.
 * - High transparency (opacity 0.34, depthWrite false) allowing unobstructed visibility
 *   of the seabed, submarine cable, and earthquake epicenter below.
 * - Tsunami mode: animated sea-level rise (+0.7m) and propagating solitary surge swell.
 * - Non-tsunami mode: strictly nominal sea level with continuous ambient waves.
 */
function OceanSurface({
  active,
  tsunami,
  intensity,
  earthquakeId,
}: {
  active: boolean;
  tsunami: boolean;
  intensity: number;
  earthquakeId: number;
}) {
  const surfaceGroup = useRef<THREE.Group>(null);
  const surfaceMesh = useRef<THREE.Mesh>(null);
  const animStartTime = useRef<number | null>(null);
  const prevId = useRef<number>(earthquakeId);

  // High-resolution plane for continuous wave fluid deformation
  const { geometry, basePositions } = useMemo(() => {
    const geo = new THREE.PlaneGeometry(38, 28, 96, 72);
    const positions = geo.attributes.position;
    const base = new Float32Array(positions.count * 3);

    for (let i = 0; i < positions.count; i++) {
      base[i * 3] = positions.getX(i);
      base[i * 3 + 1] = positions.getY(i);
      base[i * 3 + 2] = positions.getZ(i);
    }
    return { geometry: geo, basePositions: base };
  }, []);

  // Luminous perimeter frame delineating the water surface boundary
  const perimeterLine = useMemo(() => {
    const pts = [
      new THREE.Vector3(-19, -14, 0),
      new THREE.Vector3(19, -14, 0),
      new THREE.Vector3(19, 14, 0),
      new THREE.Vector3(-19, 14, 0),
      new THREE.Vector3(-19, -14, 0),
    ];
    return new THREE.BufferGeometry().setFromPoints(pts);
  }, []);

  useFrame(({ clock }) => {
    if (!surfaceMesh.current || !surfaceGroup.current) return;

    if (earthquakeId !== prevId.current) {
      prevId.current = earthquakeId;
      animStartTime.current = clock.elapsedTime;
    }

    const t = clock.elapsedTime;
    const posAttr = geometry.attributes.position as THREE.BufferAttribute;

    let elapsed = 0;
    if (active && animStartTime.current !== null) {
      elapsed = t - animStartTime.current;
    }

    const tsunamiDuration = 9.0;
    const tsunamiActive = tsunami && active && elapsed < tsunamiDuration;

    let seaLevelRise = 0;
    let tsunamiSwellAmplitude = 0;

    if (tsunamiActive) {
      const swellProgress = elapsed / tsunamiDuration;
      const surgeEnvelope = Math.sin(swellProgress * Math.PI);
      seaLevelRise = surgeEnvelope * (0.65 + intensity * 0.35);
      tsunamiSwellAmplitude = surgeEnvelope * (0.55 + intensity * 0.45);
    }

    // Smooth lerp to target sea level elevation
    surfaceGroup.current.position.y = THREE.MathUtils.lerp(
      surfaceGroup.current.position.y,
      NOMINAL_SEA_LEVEL + seaLevelRise,
      0.08
    );

    // Multi-harmonic subtle ocean wave vertex displacement
    for (let i = 0; i < posAttr.count; i++) {
      const x = basePositions[i * 3];
      const y = basePositions[i * 3 + 1];

      // Multi-directional subtle realistic ambient swells & ripples
      const swell1 = Math.sin(x * 0.28 + t * 1.3) * 0.055;
      const swell2 = Math.cos(y * 0.36 + t * 1.05 + x * 0.12) * 0.042;
      const chop = Math.sin((x * 0.72 + y * 0.58) - t * 2.1) * 0.024;
      const capillary = Math.cos((x * 1.25 - y * 1.05) + t * 2.9) * 0.012;
      const ambientWaves = swell1 + swell2 + chop + capillary;

      // Concentric seismic ripples radiating from epicenter column
      let seismicRipple = 0;
      if (active && elapsed > 0.2 && elapsed < 7.5) {
        const dx = x - EPICENTER_WORLD.x;
        const dy = y - (-EPICENTER_WORLD.z);
        const dist = Math.sqrt(dx * dx + dy * dy);
        const waveFront = dist - (elapsed - 0.2) * 5.8;
        seismicRipple =
          Math.sin(dist * 2.8 - elapsed * 11) *
          Math.exp(-dist * 0.14) *
          Math.exp(-(waveFront * waveFront) * 0.25) *
          0.1 *
          intensity;
      }

      // Solitary tsunami crest (ONLY when tsunami is active)
      let tsunamiSurge = 0;
      if (tsunamiActive) {
        const crestPos = -16 + elapsed * 4.2;
        const distToCrest = x - crestPos;
        tsunamiSurge =
          Math.exp(-(distToCrest * distToCrest) / 5.5) * tsunamiSwellAmplitude;
      }

      posAttr.setZ(i, ambientWaves + seismicRipple + tsunamiSurge);
    }

    posAttr.needsUpdate = true;
    geometry.computeVertexNormals();

    const mat = surfaceMesh.current.material as THREE.MeshStandardMaterial;
    if (tsunamiActive) {
      mat.color.lerp(new THREE.Color("#0ea5b7"), 0.08);
      mat.emissive.lerp(new THREE.Color("#033d47"), 0.08);
      mat.opacity = 0.42;
    } else {
      mat.color.lerp(new THREE.Color("#094a61"), 0.08);
      mat.emissive.lerp(new THREE.Color("#021d28"), 0.08);
      mat.opacity = 0.34;
    }
  });

  return (
    <group
      ref={surfaceGroup}
      position={[0, NOMINAL_SEA_LEVEL, 0]}
      rotation={[-Math.PI / 2, 0, 0]}
    >
      {/* High-Clarity Transparent Ocean Water Surface */}
      <mesh ref={surfaceMesh} geometry={geometry}>
        <meshStandardMaterial
          color="#094a61"
          emissive="#021d28"
          roughness={0.15}
          metalness={0.06}
          transparent
          opacity={0.34}
          side={THREE.DoubleSide}
          depthWrite={false}
        />
      </mesh>

      {/* Luminous Waterline Frame */}
      <lineLoop geometry={perimeterLine}>
        <lineBasicMaterial
          color={tsunami && active ? "#38bdf8" : "#0ea5e9"}
          transparent
          opacity={0.55}
        />
      </lineLoop>
    </group>
  );
}

/**
 * Seismic P-Wave & S-Wave Propagation:
 * - P-wave: Compressional, fast (~6.2 km/s), electric cyan.
 * - S-wave: Shear, slower (~3.6 km/s), vivid burning amber.
 * - Low-profile, delicate wavefront dome with low opacity (0.07 max, additive blending)
 *   so it NEVER blocks or obscures the cable.
 * - Distinct, non-overlapping label positions: P-wave in (+X, +Z) quadrant, S-wave in (-X, -Z) quadrant.
 */
function SeismicWaves({
  active,
  intensity,
  earthquakeId,
}: {
  active: boolean;
  intensity: number;
  earthquakeId: number;
}) {
  const startTime = useRef<number | null>(null);
  const prevId = useRef<number>(earthquakeId);

  const pWaveMesh = useRef<THREE.Mesh>(null);
  const pDomeMesh = useRef<THREE.Mesh>(null);
  const sWaveMesh = useRef<THREE.Mesh>(null);
  const sWaveTrailMesh = useRef<THREE.Mesh>(null);
  const pLabelRef = useRef<THREE.Group>(null);
  const sLabelRef = useRef<THREE.Group>(null);

  useFrame(({ clock }) => {
    if (earthquakeId !== prevId.current) {
      prevId.current = earthquakeId;
      startTime.current = clock.elapsedTime;
    }

    if (!active || startTime.current === null) {
      if (pWaveMesh.current) pWaveMesh.current.visible = false;
      if (pDomeMesh.current) pDomeMesh.current.visible = false;
      if (sWaveMesh.current) sWaveMesh.current.visible = false;
      if (sWaveTrailMesh.current) sWaveTrailMesh.current.visible = false;
      if (pLabelRef.current) pLabelRef.current.visible = false;
      if (sLabelRef.current) sLabelRef.current.visible = false;
      return;
    }

    const elapsed = clock.elapsedTime - startTime.current;
    const speedScale = 0.88 + intensity * 0.32;

    // P-wave parameters: Primary compressional wave (~6.2 units/s)
    const pSpeed = 6.2 * speedScale;
    const pMaxRadius = 14.0;
    const pDuration = pMaxRadius / pSpeed;
    const pRadius = Math.min(pMaxRadius, elapsed * pSpeed);

    if (elapsed < pDuration && pWaveMesh.current && pDomeMesh.current) {
      pWaveMesh.current.visible = true;
      pDomeMesh.current.visible = true;
      const progress = pRadius / pMaxRadius;
      const pScale = pRadius;

      pWaveMesh.current.scale.set(pScale, pScale, 1);
      const pMat = pWaveMesh.current.material as THREE.MeshBasicMaterial;
      pMat.opacity = Math.max(0, (1 - progress) * 0.95 * Math.min(1, intensity * 1.2));

      // Delicate, low-profile compression dome hugging seabed (max height 0.55, opacity ~0.06)
      // Never envelopes or obscures the cable!
      pDomeMesh.current.scale.set(pScale, Math.min(0.55, pScale * 0.12), pScale);
      const domeMat = pDomeMesh.current.material as THREE.MeshBasicMaterial;
      domeMat.opacity = Math.max(0, (1 - progress) * 0.07);

      // P-wave label positioned on the East (+X, +Z) quadrant of wavefront
      if (pLabelRef.current) {
        pLabelRef.current.visible = progress > 0.08 && progress < 0.88;
        pLabelRef.current.position.set(
          pScale * 0.78,
          0.38,
          pScale * 0.52
        );
      }
    } else {
      if (pWaveMesh.current) pWaveMesh.current.visible = false;
      if (pDomeMesh.current) pDomeMesh.current.visible = false;
      if (pLabelRef.current) pLabelRef.current.visible = false;
    }

    // S-wave parameters: Secondary shear wave (~3.6 units/s)
    const sSpeed = 3.6 * speedScale;
    const sMaxRadius = 12.0;
    const sDuration = sMaxRadius / sSpeed;
    const sRadius = Math.min(sMaxRadius, elapsed * sSpeed);

    if (elapsed < sDuration && sWaveMesh.current && sWaveTrailMesh.current) {
      sWaveMesh.current.visible = true;
      sWaveTrailMesh.current.visible = true;
      const progress = sRadius / sMaxRadius;
      const sScale = sRadius;

      sWaveMesh.current.scale.set(sScale, sScale, 1);
      const sMat = sWaveMesh.current.material as THREE.MeshBasicMaterial;
      sMat.opacity = Math.max(0, (1 - progress) * 0.95 * Math.min(1, intensity * 1.2));

      const trailScale = Math.max(0.1, sScale * 0.82);
      sWaveTrailMesh.current.scale.set(trailScale, trailScale, 1);
      const trailMat = sWaveTrailMesh.current.material as THREE.MeshBasicMaterial;
      trailMat.opacity = Math.max(0, (1 - progress) * 0.65);

      // S-wave label positioned on the West (-X, -Z) quadrant of wavefront
      if (sLabelRef.current) {
        sLabelRef.current.visible = progress > 0.1 && progress < 0.9;
        sLabelRef.current.position.set(
          -sScale * 0.78,
          0.38,
          -sScale * 0.52
        );
      }
    } else {
      if (sWaveMesh.current) sWaveMesh.current.visible = false;
      if (sWaveTrailMesh.current) sWaveTrailMesh.current.visible = false;
      if (sLabelRef.current) sLabelRef.current.visible = false;
    }
  });

  return (
    <group position={[EPICENTER_WORLD.x, -0.42, EPICENTER_WORLD.z]}>
      {/* P-Wave Shockwave Ring (Primary Compressional - Electric Cyan) */}
      <mesh ref={pWaveMesh} rotation={[-Math.PI / 2, 0, 0]} visible={false}>
        <ringGeometry args={[0.93, 1.0, 64]} />
        <meshBasicMaterial
          color="#00f5ff"
          transparent
          opacity={0.95}
          side={THREE.DoubleSide}
        />
      </mesh>

      {/* Reduced Size & Low-Opacity P-Wave Dome (Ethereal Acoustic Glow, Never Covers Cable) */}
      <mesh ref={pDomeMesh} position={[0, 0, 0]} visible={false}>
        <sphereGeometry args={[1, 32, 16, 0, Math.PI * 2, 0, Math.PI / 2]} />
        <meshBasicMaterial
          color="#38bdf8"
          transparent
          opacity={0.06}
          side={THREE.DoubleSide}
          wireframe
          depthWrite={false}
          blending={THREE.AdditiveBlending}
        />
      </mesh>

      {/* P-Wave Floating 3D Label (+X Sector, Zero Overlap) */}
      <group ref={pLabelRef} visible={false}>
        <Text
          fontSize={0.24}
          color="#00f5ff"
          anchorX="center"
          anchorY="middle"
          outlineWidth={0.02}
          outlineColor="#021a28"
        >
          ⚡ P-WAVE (Primary · 6.2 km/s)
        </Text>
      </group>

      {/* S-Wave Primary Shockwave Ring (Secondary Shear - Vivid Burning Amber) */}
      <mesh ref={sWaveMesh} rotation={[-Math.PI / 2, 0, 0]} visible={false}>
        <ringGeometry args={[0.88, 1.0, 64]} />
        <meshBasicMaterial
          color="#ff7700"
          transparent
          opacity={0.95}
          side={THREE.DoubleSide}
        />
      </mesh>

      {/* S-Wave Trailing Shear Undulation Ring */}
      <mesh ref={sWaveTrailMesh} rotation={[-Math.PI / 2, 0, 0]} visible={false}>
        <ringGeometry args={[0.82, 0.94, 64]} />
        <meshBasicMaterial
          color="#ffaa00"
          transparent
          opacity={0.65}
          side={THREE.DoubleSide}
        />
      </mesh>

      {/* S-Wave Floating 3D Label (-X Sector, Zero Overlap) */}
      <group ref={sLabelRef} visible={false}>
        <Text
          fontSize={0.24}
          color="#ffaa00"
          anchorX="center"
          anchorY="middle"
          outlineWidth={0.02}
          outlineColor="#241002"
        >
          〰️ S-WAVE (Shear · 3.6 km/s)
        </Text>
      </group>
    </group>
  );
}

/**
 * Earthquake Epicenter Beacon:
 * - Positioned on seabed in front of the cable with clear vertical separation.
 * - Elevated floating badge (Y = 1.6) that never collides with wavefront labels.
 */
function EpicenterBeacon({
  active,
  magnitude,
  depthKm,
  intensity,
}: {
  active: boolean;
  magnitude: number;
  depthKm: number;
  intensity: number;
}) {
  const pulseCore = useRef<THREE.Mesh>(null);
  const beaconRays = useRef<THREE.Mesh>(null);

  useFrame(({ clock }) => {
    const t = clock.elapsedTime;

    if (pulseCore.current) {
      const pulseSpeed = active ? 10 + intensity * 6 : 3;
      const scaleBase = (1 + Math.sin(t * pulseSpeed) * 0.18) * (1 + intensity * 0.2);
      pulseCore.current.scale.set(scaleBase, scaleBase, scaleBase);

      const mat = pulseCore.current.material as THREE.MeshStandardMaterial;
      mat.emissiveIntensity = active
        ? 2.6 + Math.sin(t * 16) * 1.2 + intensity
        : 1.2 + Math.sin(t * 3) * 0.3;
    }

    if (beaconRays.current) {
      const mat = beaconRays.current.material as THREE.MeshBasicMaterial;
      mat.opacity = active ? (0.4 + Math.sin(t * 8) * 0.2) * Math.min(1, intensity * 1.2) : 0.2;
    }
  });

  return (
    <group position={[EPICENTER_WORLD.x, EPICENTER_WORLD.y, EPICENTER_WORLD.z]}>
      {/* Focal Rupture Pulse Sphere */}
      <mesh ref={pulseCore} position={[0, 0.2, 0]}>
        <sphereGeometry args={[0.36, 32, 32]} />
        <meshStandardMaterial
          color="#ff1133"
          emissive="#ff1133"
          emissiveIntensity={2.0}
          roughness={0.2}
        />
      </mesh>

      {/* Concentric Seabed Base Glow Ring */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.02, 0]}>
        <ringGeometry args={[0.15, 0.85, 32]} />
        <meshBasicMaterial
          color="#ff3355"
          transparent
          opacity={0.7}
          side={THREE.DoubleSide}
        />
      </mesh>

      {/* Vertical Holographic Telemetry Beacon Beam */}
      <mesh ref={beaconRays} position={[0, 1.4, 0]}>
        <cylinderGeometry args={[0.05, 0.35, 2.8, 16, 1, true]} />
        <meshBasicMaterial
          color="#ff4466"
          transparent
          opacity={0.25}
          side={THREE.DoubleSide}
          blending={THREE.AdditiveBlending}
        />
      </mesh>

      {/* Clean Elevated 3D Badge (Y = 1.75) with Zero Label Collision */}
      <group position={[0, 1.75, 0]}>
        <Text
          position={[0, 0.16, 0]}
          fontSize={0.24}
          color="#ff3355"
          anchorX="center"
          anchorY="bottom"
          outlineWidth={0.02}
          outlineColor="#2a0008"
        >
          🔴 SEISMIC EPICENTRE
        </Text>
        <Text
          position={[0, 0, 0]}
          fontSize={0.16}
          color="#ffffff"
          anchorX="center"
          anchorY="top"
          outlineWidth={0.015}
          outlineColor="#021420"
        >
          {`M${magnitude.toFixed(1)} · Depth: ${depthKm.toFixed(1)} km`}
        </Text>
      </group>
    </group>
  );
}

/**
 * Dynamic marine snow & suspended sediment particles.
 */
function SedimentParticles({
  active,
  intensity,
}: {
  active: boolean;
  intensity: number;
}) {
  const count = 150;
  const particlesRef = useRef<THREE.InstancedMesh>(null);

  const data = useMemo(() => {
    return Array.from({ length: count }, () => ({
      x: (Math.random() - 0.5) * 28,
      y: -0.6 + Math.random() * 4.2,
      z: (Math.random() - 0.5) * 18,
      speedY: 0.003 + Math.random() * 0.005,
      phase: Math.random() * Math.PI * 2,
      scale: 0.02 + Math.random() * 0.025,
    }));
  }, [count]);

  const dummy = useMemo(() => new THREE.Object3D(), []);

  useFrame(({ clock }) => {
    if (!particlesRef.current) return;

    const t = clock.elapsedTime;
    const quakeForce = active ? intensity * 0.08 : 0;

    data.forEach((p, i) => {
      p.y -= p.speedY;
      p.x += Math.sin(t * 0.6 + p.phase) * 0.003;

      if (active) {
        const dist = Math.hypot(p.x - EPICENTER_WORLD.x, p.z - EPICENTER_WORLD.z);
        const proximity = Math.max(0, 1 - dist / 11);
        p.y += quakeForce * proximity * (0.8 + Math.sin(t * 12 + i) * 0.4);
        p.x += Math.cos(t * 14 + p.phase) * quakeForce * 0.5;
      }

      if (p.y < -0.7) p.y = 3.8;
      else if (p.y > 4.2) p.y = -0.6;

      dummy.position.set(p.x, p.y, p.z);
      dummy.scale.setScalar(active ? p.scale * (1 + intensity * 0.5) : p.scale);
      dummy.updateMatrix();

      particlesRef.current!.setMatrixAt(i, dummy.matrix);
    });

    particlesRef.current.instanceMatrix.needsUpdate = true;
  });

  return (
    <instancedMesh ref={particlesRef} args={[undefined, undefined, count]}>
      <sphereGeometry args={[1, 6, 6]} />
      <meshBasicMaterial
        color="#a2e8f5"
        transparent
        opacity={active ? 0.75 : 0.4}
      />
    </instancedMesh>
  );
}

/**
 * Submarine Telecommunication Cable:
 * - High-visibility armored profile with luminous fiber optic strain tracer.
 * - Realistic physical flexing and harmonic wave vibration during seismic activity:
 *   each vertex along the cable undulates dynamically when struck by P and S wavefronts.
 * - Subsea repeaters & seabed anchor saddles.
 * - Clean severance separation with spark burst when broken.
 */
function Cable({
  broken,
  earthquakeId,
  intensity,
  riskScore,
  riskCategory,
  active,
}: CableProps) {
  const leftGroup = useRef<THREE.Group>(null);
  const rightGroup = useRef<THREE.Group>(null);
  const leftMesh = useRef<THREE.Mesh>(null);
  const rightMesh = useRef<THREE.Mesh>(null);
  const leftTracerMesh = useRef<THREE.Mesh>(null);
  const rightTracerMesh = useRef<THREE.Mesh>(null);

  const prevId = useRef(earthquakeId);
  const animStartTime = useRef<number | null>(null);

  // Spark burst particles when cable breaks
  const sparks = useMemo(
    () =>
      Array.from({ length: 16 }, () => ({
        offset: new THREE.Vector3(
          (Math.random() - 0.5) * 0.7,
          (Math.random() - 0.5) * 0.6,
          (Math.random() - 0.5) * 0.6
        ),
      })),
    []
  );

  // Left Cable Geometry (spans X from -4.5 to 0) with 32 radial segments for smooth bending
  const { leftGeo, leftBasePos } = useMemo(() => {
    const geo = new THREE.CylinderGeometry(0.105, 0.105, 4.5, 16, 32);
    // Orient cylinder along X-axis
    geo.rotateZ(-Math.PI / 2);
    // Align right end at X = 0
    geo.translate(-2.25, 0, 0);

    const pos = geo.attributes.position;
    const base = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      base[i * 3] = pos.getX(i);
      base[i * 3 + 1] = pos.getY(i);
      base[i * 3 + 2] = pos.getZ(i);
    }
    return { leftGeo: geo, leftBasePos: base };
  }, []);

  // Right Cable Geometry (spans X from 0 to +4.5) with 32 radial segments for smooth bending
  const { rightGeo, rightBasePos } = useMemo(() => {
    const geo = new THREE.CylinderGeometry(0.105, 0.105, 4.5, 16, 32);
    geo.rotateZ(-Math.PI / 2);
    // Align left end at X = 0
    geo.translate(2.25, 0, 0);

    const pos = geo.attributes.position;
    const base = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      base[i * 3] = pos.getX(i);
      base[i * 3 + 1] = pos.getY(i);
      base[i * 3 + 2] = pos.getZ(i);
    }
    return { rightGeo: geo, rightBasePos: base };
  }, []);

  // Luminous fiber optic tracer ribbon geometries
  const { leftTracerGeo, rightTracerGeo } = useMemo(() => {
    const lGeo = new THREE.CylinderGeometry(0.025, 0.025, 4.45, 8, 32);
    lGeo.rotateZ(-Math.PI / 2);
    lGeo.translate(-2.25, 0.08, 0);

    const rGeo = new THREE.CylinderGeometry(0.025, 0.025, 4.45, 8, 32);
    rGeo.rotateZ(-Math.PI / 2);
    rGeo.translate(2.25, 0.08, 0);

    return { leftTracerGeo: lGeo, rightTracerGeo: rGeo };
  }, []);

  useFrame(({ clock }) => {
    if (earthquakeId !== prevId.current) {
      prevId.current = earthquakeId;
      animStartTime.current = clock.elapsedTime;
    }

    const t = clock.elapsedTime;
    let elapsed = 0;
    if (active && animStartTime.current !== null) {
      elapsed = t - animStartTime.current;
    }

    // Dynamic wave vibration physics along the cable
    const pSpeed = 6.2;
    const sSpeed = 3.6;
    const riskFactor = Math.max(0.2, Math.min(1.0, riskScore / 100));

    // Update Left Cable Vertices
    if (leftMesh.current) {
      const pos = leftGeo.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < pos.count; i++) {
        const bx = leftBasePos[i * 3];
        const by = leftBasePos[i * 3 + 1];
        const bz = leftBasePos[i * 3 + 2];

        let dy = 0;
        let dz = 0;

        if (active && elapsed > 0 && !broken) {
          const distToEpicenter = Math.hypot(bx - EPICENTER_WORLD.x, EPICENTER_WORLD.z);
          const tP = distToEpicenter / pSpeed;
          const tS = distToEpicenter / sSpeed;

          // P-wave high-frequency compressional micro-vibration
          if (elapsed > tP) {
            const pAge = elapsed - tP;
            const pDecay = Math.exp(-pAge * 0.7);
            dy += Math.sin(pAge * 28 + bx * 4.5) * 0.035 * intensity * pDecay;
          }

          // S-wave transverse shear harmonic oscillation (dramatic flexing)
          if (elapsed > tS) {
            const sAge = elapsed - tS;
            const sDecay = Math.max(0, 1 - sAge / 6.5) * Math.min(1, sAge * 3.5);
            const amp = (0.07 + riskFactor * 0.26) * intensity * sDecay;

            const wave1 = Math.sin(bx * 1.6 - sAge * 14) * 0.7;
            const wave2 = Math.cos(bx * 3.4 - sAge * 19) * 0.3;
            dy += (wave1 + wave2) * amp;
            dz += Math.cos(bx * 2.0 - sAge * 12) * (amp * 0.55);
          }
        }

        pos.setXYZ(i, bx, by + dy, bz + dz);
      }
      pos.needsUpdate = true;
      leftGeo.computeVertexNormals();
    }

    // Update Right Cable Vertices
    if (rightMesh.current) {
      const pos = rightGeo.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < pos.count; i++) {
        const bx = rightBasePos[i * 3];
        const by = rightBasePos[i * 3 + 1];
        const bz = rightBasePos[i * 3 + 2];

        let dy = 0;
        let dz = 0;

        if (active && elapsed > 0 && !broken) {
          const distToEpicenter = Math.hypot(bx - EPICENTER_WORLD.x, EPICENTER_WORLD.z);
          const tP = distToEpicenter / pSpeed;
          const tS = distToEpicenter / sSpeed;

          if (elapsed > tP) {
            const pAge = elapsed - tP;
            const pDecay = Math.exp(-pAge * 0.7);
            dy += Math.sin(pAge * 28 + bx * 4.5) * 0.035 * intensity * pDecay;
          }

          if (elapsed > tS) {
            const sAge = elapsed - tS;
            const sDecay = Math.max(0, 1 - sAge / 6.5) * Math.min(1, sAge * 3.5);
            const amp = (0.07 + riskFactor * 0.26) * intensity * sDecay;

            const wave1 = Math.sin(bx * 1.6 - sAge * 14) * 0.7;
            const wave2 = Math.cos(bx * 3.4 - sAge * 19) * 0.3;
            dy += (wave1 + wave2) * amp;
            dz += -Math.cos(bx * 2.0 - sAge * 12) * (amp * 0.55);
          }
        }

        pos.setXYZ(i, bx, by + dy, bz + dz);
      }
      pos.needsUpdate = true;
      rightGeo.computeVertexNormals();
    }

    // Severance gap separation logic
    const separation = broken ? 0.75 : 0;
    if (leftGroup.current) {
      leftGroup.current.position.x = THREE.MathUtils.lerp(
        leftGroup.current.position.x,
        -separation,
        0.08
      );
      leftGroup.current.position.y = -0.35 - (broken ? 0.14 : 0);
      leftGroup.current.rotation.z = broken ? -0.07 : 0;
    }

    if (rightGroup.current) {
      rightGroup.current.position.x = THREE.MathUtils.lerp(
        rightGroup.current.position.x,
        separation,
        0.08
      );
      rightGroup.current.position.y = -0.35 - (broken ? 0.14 : 0);
      rightGroup.current.rotation.z = broken ? 0.07 : 0;
    }

    // Dynamic strain emissive color based on risk category
    let targetEmissive = new THREE.Color("#00e5ff");
    if (broken) {
      targetEmissive = new THREE.Color("#ff1144");
    } else if (riskCategory === "HIGH" || riskScore >= 60) {
      targetEmissive = new THREE.Color("#ff2255");
    } else if (riskCategory === "MODERATE" || riskScore >= 30) {
      targetEmissive = new THREE.Color("#ffaa00");
    } else {
      targetEmissive = new THREE.Color("#00f5ff");
    }

    const pulseIntensity = active
      ? 1.5 + Math.sin(t * 12) * 0.8
      : broken
        ? 2.2
        : 0.6;

    if (leftTracerMesh.current) {
      const mat = leftTracerMesh.current.material as THREE.MeshStandardMaterial;
      mat.emissive.lerp(targetEmissive, 0.1);
      mat.emissiveIntensity = pulseIntensity;
    }
    if (rightTracerMesh.current) {
      const mat = rightTracerMesh.current.material as THREE.MeshStandardMaterial;
      mat.emissive.lerp(targetEmissive, 0.1);
      mat.emissiveIntensity = pulseIntensity;
    }
  });

  return (
    <group position={[0, -0.35, 0]}>
      {/* Severance warning discharge illumination */}
      {broken && (
        <>
          <pointLight
            position={[0, 0, 0]}
            color="#ff1133"
            intensity={5.0}
            distance={6}
          />
          {sparks.map((s, idx) => (
            <mesh
              key={`spark-${idx}`}
              position={[s.offset.x, s.offset.y, s.offset.z]}
            >
              <sphereGeometry args={[0.025, 8, 8]} />
              <meshBasicMaterial color="#ffe066" />
            </mesh>
          ))}
          {/* Severance label placed cleanly above rupture point */}
          <group position={[0, 0.55, -0.2]}>
            <Text
              fontSize={0.24}
              color="#ff3355"
              anchorX="center"
              anchorY="bottom"
              outlineWidth={0.02}
              outlineColor="#2a0008"
            >
              ⚠️ CABLE SEVERANCE DETECTED
            </Text>
            <Text
              position={[0, -0.2, 0]}
              fontSize={0.15}
              color="#ffc1cc"
              anchorX="center"
              anchorY="top"
              outlineWidth={0.015}
              outlineColor="#1a0005"
            >
              OPTICAL LINK TERMINATED AT FAULT RIFT
            </Text>
          </group>
        </>
      )}

      {/* Subsea Anchoring Saddles */}
      {[-3.6, -1.8, 1.8, 3.6].map((xPos, idx) => (
        <group key={`saddle-${idx}`} position={[xPos, -0.06, 0]}>
          <mesh>
            <boxGeometry args={[0.22, 0.18, 0.32]} />
            <meshStandardMaterial color="#2d4a57" metalness={0.7} roughness={0.3} />
          </mesh>
        </group>
      ))}

      {/* Subsea Optical Repeaters / Booster Nodes */}
      {[-2.6, -1.1, 1.1, 2.6].map((xPos, idx) => (
        <group key={`repeater-${idx}`} position={[xPos, 0, 0]}>
          <mesh rotation={[0, 0, Math.PI / 2]}>
            <cylinderGeometry args={[0.15, 0.15, 0.32, 16]} />
            <meshStandardMaterial
              color="#375565"
              metalness={0.8}
              roughness={0.25}
            />
          </mesh>
        </group>
      ))}

      {/* Left Cable Armored Section */}
      <group ref={leftGroup}>
        <mesh ref={leftMesh} geometry={leftGeo}>
          <meshStandardMaterial
            color="#22d9e8"
            emissive="#064f5e"
            emissiveIntensity={0.35}
            metalness={0.55}
            roughness={0.28}
          />
        </mesh>
        {/* Luminous Optical Fiber Core Ribbon */}
        <mesh ref={leftTracerMesh} geometry={leftTracerGeo}>
          <meshStandardMaterial
            color="#00f5ff"
            emissive="#00f5ff"
            emissiveIntensity={0.8}
            metalness={0.2}
            roughness={0.1}
          />
        </mesh>
      </group>

      {/* Right Cable Armored Section */}
      <group ref={rightGroup}>
        <mesh ref={rightMesh} geometry={rightGeo}>
          <meshStandardMaterial
            color="#22d9e8"
            emissive="#064f5e"
            emissiveIntensity={0.35}
            metalness={0.55}
            roughness={0.28}
          />
        </mesh>
        {/* Luminous Optical Fiber Core Ribbon */}
        <mesh ref={rightTracerMesh} geometry={rightTracerGeo}>
          <meshStandardMaterial
            color="#00f5ff"
            emissive="#00f5ff"
            emissiveIntensity={0.8}
            metalness={0.2}
            roughness={0.1}
          />
        </mesh>
      </group>
    </group>
  );
}

/**
 * 3D Underwater Scene composing ocean floor, water surface, caustics, and waves.
 * - Perfectly balanced lighting & atmospheric depth.
 * - Camera angle captures seabed, cable, and epicentre with complete visual clarity.
 */
function UnderwaterScene({
  broken,
  active,
  earthquakeId,
  selectedEarthquake,
}: {
  broken: boolean;
  active: boolean;
  earthquakeId: number;
  selectedEarthquake: Assessment | null;
}) {
  const magnitude = selectedEarthquake?.magnitude ?? 4.5;
  const depthKm = selectedEarthquake?.depth_km ?? 15.0;
  const riskScore = selectedEarthquake?.cable_risk_score ?? 35;
  const riskCategory = selectedEarthquake?.cable_risk_category ?? "UNKNOWN";
  const tsunami = selectedEarthquake?.tsunami ?? false;

  const intensity = useMemo(() => {
    const magNorm = Math.min(1, Math.max(0.1, (magnitude - 2) / 6.5));
    const riskNorm = Math.min(1, Math.max(0.1, riskScore / 100));
    return Math.min(1.0, Math.max(0.15, magNorm * 0.4 + riskNorm * 0.6));
  }, [magnitude, riskScore]);

  return (
    <>
      <color attach="background" args={["#01101d"]} />
      <fog attach="fog" args={["#01101d", 14, 32]} />

      {/* Realistic Ocean Lighting Rig */}
      <ambientLight intensity={0.95} color="#052435" />
      <directionalLight
        position={[6, 14, 6]}
        intensity={2.3}
        color="#67e8f9"
      />
      <directionalLight
        position={[-6, 5, -5]}
        intensity={1.0}
        color="#0284c7"
      />
      <pointLight
        position={[EPICENTER_WORLD.x, 0.4, EPICENTER_WORLD.z]}
        color={active ? "#ff2244" : "#00d0ff"}
        intensity={active ? 2.8 : 1.2}
        distance={12}
      />

      {/* Transparent Ocean Water Surface */}
      <OceanSurface
        active={active}
        tsunami={tsunami}
        intensity={intensity}
        earthquakeId={earthquakeId}
      />

      {/* Bathymetric Seabed with Tectonic Rift & Rocks */}
      <Seabed
        active={active}
        intensity={intensity}
        earthquakeId={earthquakeId}
        riskScore={riskScore}
      />

      {/* Turbidity Sediment Plume & Marine Snow */}
      <SedimentParticles active={active} intensity={intensity} />

      {/* Seismic P-Wave & S-Wave Propagation */}
      <SeismicWaves
        active={active}
        intensity={intensity}
        earthquakeId={earthquakeId}
      />

      {/* Earthquake Epicenter Beacon */}
      <EpicenterBeacon
        active={active}
        magnitude={magnitude}
        depthKm={depthKm}
        intensity={intensity}
      />

      {/* High-Visibility Submarine Telecommunication Cable */}
      <Cable
        broken={broken}
        earthquakeId={earthquakeId}
        magnitude={magnitude}
        intensity={intensity}
        riskScore={riskScore}
        riskCategory={riskCategory}
        active={active}
      />

      {/* Elevated Background Status Banner (Zero Label Overlap) */}
      <group position={[0, 2.8, -4.5]}>
        <Text
          position={[0, 0.22, 0]}
          fontSize={0.28}
          color="#ffffff"
          anchorX="center"
          outlineWidth={0.02}
          outlineColor="#01101d"
        >
          {broken
            ? "CABLE SEVERANCE SIMULATED"
            : active
              ? tsunami
                ? "P & S SEISMIC PROPAGATION · TSUNAMI SWELL SIMULATED"
                : "P & S SEISMIC PROPAGATION ACTIVE"
              : "SUBMARINE CABLE IN SITU"}
        </Text>
        <Text
          position={[0, -0.15, 0]}
          fontSize={0.16}
          color={tsunami ? "#ffd166" : "#7ce8ff"}
          anchorX="center"
          outlineWidth={0.015}
          outlineColor="#01101d"
        >
          {tsunami
            ? `⚠️ TSUNAMI FLAG: POSITIVE · SEA LEVEL ELEVATED · RISK INTENSITY: ${(intensity * 100).toFixed(0)}%`
            : `NO TSUNAMI ACTIVITY INDICATED · SEA LEVEL NOMINAL · RISK INTENSITY: ${(intensity * 100).toFixed(0)}%`}
        </Text>
      </group>

      {/* OrbitControls configured for crystal-clear view of seabed, cable, and epicenter */}
      <OrbitControls
        target={[0, 0.1, 0.4]}
        enableDamping
        dampingFactor={0.08}
        minDistance={4}
        maxDistance={18}
        maxPolarAngle={Math.PI / 2.05}
        minPolarAngle={Math.PI / 6}
      />
    </>
  );
}

export default function CableSimulation3D({ selectedEarthquake }: Props) {
  const [broken, setBroken] = useState(false);
  const [active, setActive] = useState(false);
  const [earthquakeId, setEarthquakeId] = useState(0);
  const [elapsedWaveSeconds, setElapsedWaveSeconds] = useState(0);

  const magnitude = selectedEarthquake?.magnitude ?? null;
  const depth = selectedEarthquake?.depth_km ?? null;
  const distance = selectedEarthquake?.cable_distance_km ?? null;
  const riskScore = selectedEarthquake?.cable_risk_score ?? null;
  const riskCategory = selectedEarthquake?.cable_risk_category ?? "UNKNOWN";
  const isTsunami = selectedEarthquake?.tsunami ?? false;

  // Real-time wave propagation counter
  useEffect(() => {
    let interval: ReturnType<typeof setInterval> | null = null;
    if (active) {
      setElapsedWaveSeconds(0);
      interval = setInterval(() => {
        setElapsedWaveSeconds((prev) => {
          if (prev >= 8) {
            if (interval) clearInterval(interval);
            return 8.0;
          }
          return Math.round((prev + 0.2) * 10) / 10;
        });
      }, 200);
    } else {
      setElapsedWaveSeconds(0);
    }
    return () => {
      if (interval) clearInterval(interval);
    };
  }, [active, earthquakeId]);

  function speakRiskAlert() {
    if (!selectedEarthquake) return;

    if (!("speechSynthesis" in window)) {
      alert("Voice alerts are not supported in this browser.");
      return;
    }

    const category = (selectedEarthquake.cable_risk_category || "").toUpperCase();

    const messages: Record<string, string> = {
      HIGH: "Warning! High cable exposure detected. Engineering assessment is recommended.",
      MODERATE: "Caution! Moderate cable exposure detected. Increase monitoring.",
      LOW: "Low cable exposure detected. Continue routine monitoring.",
    };

    const message =
      messages[category] ??
      "Risk category is unavailable for this earthquake.";

    window.speechSynthesis.cancel();

    const speech = new SpeechSynthesisUtterance(message);
    speech.rate = 0.9;
    speech.pitch = 1;

    window.speechSynthesis.speak(speech);
  }

  function startEarthquake() {
    if (!selectedEarthquake) return;

    setBroken(false);
    setActive(true);
    setEarthquakeId((id) => id + 1);
  }

  function simulateCableBreak() {
    if (!selectedEarthquake) return;

    setActive(false);
    setBroken(true);
  }

  function resetSimulation() {
    setBroken(false);
    setActive(false);
    setEarthquakeId(0);
    setElapsedWaveSeconds(0);
  }

  // Calculated dynamic vibration strain percentage for live display
  const vibrationPercent = useMemo(() => {
    if (!riskScore) return 20;
    return Math.min(100, Math.round(riskScore * 1.05));
  }, [riskScore]);

  return (
    <section style={{ padding: "16px 0", color: "white" }}>
      {/* =========================================================================
          LIVE EVENT STATUS PANEL (Magnitude, Depth, Tsunami Status, Cable-Risk)
          ========================================================================= */}
      <div
        style={{
          background: "linear-gradient(135deg, rgba(8, 26, 40, 0.95), rgba(12, 38, 58, 0.95))",
          border: "1px solid #1a5670",
          borderRadius: "14px",
          padding: "20px 24px",
          marginBottom: "18px",
          boxShadow: "0 6px 24px rgba(0, 10, 20, 0.4)",
        }}
      >
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: "12px",
            marginBottom: "16px",
            borderBottom: "1px solid rgba(26, 86, 112, 0.5)",
            paddingBottom: "12px",
          }}
        >
          <div>
            <span
              style={{
                color: "#16d9df",
                fontSize: "11px",
                letterSpacing: "2px",
                fontWeight: 700,
              }}
            >
              LIVE EVENT STATUS PANEL · NEXUS ABYSS
            </span>
            <h3 style={{ margin: "4px 0 0", fontSize: "18px", color: "#e8f4fc" }}>
              {selectedEarthquake
                ? `${selectedEarthquake.location} (${selectedEarthquake.usgs_id})`
                : "No Earthquake Selected"}
            </h3>
          </div>

          {/* Mandatory illustrative simulation label */}
          <span
            style={{
              background: "rgba(255, 181, 71, 0.15)",
              color: "#ffc14d",
              padding: "6px 12px",
              borderRadius: "6px",
              fontSize: "11px",
              border: "1px solid #ffb547",
              fontWeight: 700,
              letterSpacing: "0.5px",
            }}
          >
            ⚠️ ILLUSTRATIVE SIMULATION · NOT A MEASURED PHYSICAL PREDICTION
          </span>
        </div>

        {/* 4 Core Parameters Status Grid */}
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))",
            gap: "14px",
          }}
        >
          {/* 1. Magnitude */}
          <div
            style={{
              background: "rgba(6, 20, 32, 0.7)",
              border: "1px solid #1c4e66",
              borderRadius: "10px",
              padding: "14px",
            }}
          >
            <div style={{ color: "#7fa8c0", fontSize: "11px", letterSpacing: "1px" }}>
              SEISMIC MAGNITUDE
            </div>
            <div
              style={{
                fontSize: "26px",
                fontWeight: 800,
                color: "#25d9e8",
                margin: "4px 0",
              }}
            >
              {magnitude != null ? `M ${magnitude.toFixed(1)}` : "N/A"}
            </div>
            <span
              style={{
                fontSize: "11px",
                color: magnitude && magnitude >= 6.5 ? "#ff526e" : "#9ac6d5",
                fontWeight: 600,
              }}
            >
              {magnitude == null
                ? "Awaiting Selection"
                : magnitude >= 7.0
                  ? "Major Seismic Event"
                  : magnitude >= 6.0
                    ? "Strong Seismic Event"
                    : "Moderate Seismic Event"}
            </span>
          </div>

          {/* 2. Hypocenter Depth */}
          <div
            style={{
              background: "rgba(6, 20, 32, 0.7)",
              border: "1px solid #1c4e66",
              borderRadius: "10px",
              padding: "14px",
            }}
          >
            <div style={{ color: "#7fa8c0", fontSize: "11px", letterSpacing: "1px" }}>
              FOCAL DEPTH
            </div>
            <div
              style={{
                fontSize: "26px",
                fontWeight: 800,
                color: "#e0edf5",
                margin: "4px 0",
              }}
            >
              {depth != null ? `${depth.toFixed(1)} km` : "N/A"}
            </div>
            <span style={{ fontSize: "11px", color: "#9ac6d5" }}>
              {depth == null
                ? "Awaiting Selection"
                : depth < 30
                  ? "Shallow Crustal (High Surface Impact)"
                  : depth < 70
                    ? "Intermediate Depth"
                    : "Deep Focus"}
            </span>
          </div>

          {/* 3. Tsunami Status */}
          <div
            style={{
              background: isTsunami
                ? "rgba(255, 77, 109, 0.12)"
                : "rgba(6, 214, 160, 0.08)",
              border: `1px solid ${isTsunami ? "#ff4d6d" : "#06d6a0"}`,
              borderRadius: "10px",
              padding: "14px",
            }}
          >
            <div style={{ color: "#7fa8c0", fontSize: "11px", letterSpacing: "1px" }}>
              TSUNAMI STATUS
            </div>
            <div
              style={{
                fontSize: "20px",
                fontWeight: 800,
                color: isTsunami ? "#ff4d6d" : "#06d6a0",
                margin: "4px 0",
              }}
            >
              {isTsunami ? "⚠️ TSUNAMI INDICATED" : "🛡️ NOMINAL SEA LEVEL"}
            </div>
            <span
              style={{
                fontSize: "11px",
                color: isTsunami ? "#ff99aa" : "#8ae0c8",
              }}
            >
              {isTsunami
                ? "USGS Flag Active · Swell & Sea-Level Rise Animated"
                : "No Tsunami Flag · Baseline Sea Level Maintained"}
            </span>
          </div>

          {/* 4. Cable-Risk Category & Score */}
          <div
            style={{
              background: "rgba(6, 20, 32, 0.7)",
              border: "1px solid #1c4e66",
              borderRadius: "10px",
              padding: "14px",
            }}
          >
            <div style={{ color: "#7fa8c0", fontSize: "11px", letterSpacing: "1px" }}>
              CABLE-RISK CATEGORY
            </div>
            <div
              style={{
                fontSize: "24px",
                fontWeight: 800,
                color:
                  riskCategory === "HIGH"
                    ? "#ff4d6d"
                    : riskCategory === "MODERATE"
                      ? "#ffbe0b"
                      : "#06d6a0",
                margin: "4px 0",
              }}
            >
              {riskCategory || "UNKNOWN"}
            </div>
            <span style={{ fontSize: "11px", color: "#9ac6d5" }}>
              Score: {riskScore != null ? `${riskScore.toFixed(1)} / 100` : "N/A"} ·
              Vibration: {vibrationPercent}%
            </span>
          </div>
        </div>
      </div>

      {/* =========================================================================
          3D SIMULATION CANVAS CONTAINER
          ========================================================================= */}
      <div
        style={{
          height: "540px",
          borderRadius: "16px",
          overflow: "hidden",
          border: "1px solid #176078",
          boxShadow: "0 8px 32px rgba(0, 18, 30, 0.6)",
          position: "relative",
          background: "#01101d",
        }}
      >
        {/* Adjusted Camera Angle: elevated perspective clearly displaying Seabed, Cable, and Epicenter */}
        <Canvas camera={{ position: [0, 5.2, 8.8], fov: 46 }}>
          <UnderwaterScene
            broken={broken}
            active={active}
            earthquakeId={earthquakeId}
            selectedEarthquake={selectedEarthquake}
          />
        </Canvas>

        {/* Top-Right Disclaimer Watermark */}
        <div
          style={{
            position: "absolute",
            top: "12px",
            right: "14px",
            background: "rgba(3, 15, 25, 0.75)",
            border: "1px solid rgba(22, 217, 223, 0.3)",
            borderRadius: "6px",
            padding: "4px 10px",
            fontSize: "10px",
            color: "#9ac6d5",
            pointerEvents: "none",
            letterSpacing: "0.5px",
          }}
        >
          ILLUSTRATIVE SIMULATION · NOT PHYSICAL MEASUREMENT
        </div>

        {/* Real-time wave propagation HUD timeline overlay */}
        {active && (
          <div
            style={{
              position: "absolute",
              bottom: "16px",
              left: "16px",
              right: "16px",
              background: "rgba(4, 20, 32, 0.92)",
              border: "1px solid #16d9df",
              borderRadius: "8px",
              padding: "10px 16px",
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              flexWrap: "wrap",
              gap: "10px",
              fontSize: "12px",
            }}
          >
            <div>
              <span style={{ color: "#16d9df", fontWeight: "bold" }}>
                ⚡ P-WAVE:{" "}
              </span>
              <span style={{ color: "#ffffff" }}>
                {(elapsedWaveSeconds * 6.2).toFixed(1)} km (Compressional) ·{" "}
              </span>
              <span style={{ color: "#ffaa00", fontWeight: "bold" }}>
                〰️ S-WAVE:{" "}
              </span>
              <span style={{ color: "#ffffff" }}>
                {(elapsedWaveSeconds * 3.6).toFixed(1)} km (Shear) [T+{" "}
                {elapsedWaveSeconds.toFixed(1)}s]
              </span>
            </div>

            <div>
              <span style={{ color: isTsunami ? "#ffbe0b" : "#9ac6d5" }}>
                {isTsunami
                  ? "🌊 Tsunami Swell Propagating (+0.7m Sea-Level Rise)"
                  : "🛡️ Nominal Sea Level · Subtle Ocean Waves"}
              </span>
            </div>
          </div>
        )}
      </div>

      {/* =========================================================================
          SIMULATION CONTROLS
          ========================================================================= */}
      <div
        style={{
          marginTop: "18px",
          display: "flex",
          gap: "12px",
          flexWrap: "wrap",
        }}
      >
        <button
          onClick={startEarthquake}
          disabled={!selectedEarthquake}
          style={{
            padding: "10px 18px",
            borderRadius: "8px",
            background: active ? "#0b7185" : "#102b3d",
            color: "#25d9e8",
            border: "1px solid #25d9e8",
            fontWeight: 700,
            cursor: selectedEarthquake ? "pointer" : "not-allowed",
          }}
        >
          ▶ Start Earthquake
        </button>

        <button
          onClick={simulateCableBreak}
          disabled={!selectedEarthquake}
          style={{
            padding: "10px 18px",
            borderRadius: "8px",
            background: broken ? "#5a1322" : "#102b3d",
            color: "#ff526e",
            border: "1px solid #ff526e",
            fontWeight: 700,
            cursor: selectedEarthquake ? "pointer" : "not-allowed",
          }}
        >
          ⚡ Simulate Cable Break
        </button>

        <button
          onClick={resetSimulation}
          style={{
            padding: "10px 18px",
            borderRadius: "8px",
            background: "#102b3d",
            color: "#b8dce8",
            border: "1px solid #24536a",
            fontWeight: 600,
            cursor: "pointer",
          }}
        >
          ↺ Reset Simulation
        </button>

        <button
          onClick={speakRiskAlert}
          disabled={!selectedEarthquake}
          style={{
            padding: "10px 18px",
            borderRadius: "8px",
            background: "#102b3d",
            color: "#25d9e8",
            border: "1px solid #1b8ca5",
            fontWeight: 600,
            cursor: selectedEarthquake ? "pointer" : "not-allowed",
          }}
        >
          🔊 Speak Risk Alert
        </button>
      </div>

      {/* =========================================================================
          DETAILED SIMULATION TELEMETRY ATTRIBUTES
          ========================================================================= */}
      <div
        style={{
          marginTop: "18px",
          color: "#b8dce8",
          lineHeight: 1.8,
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
          gap: "10px",
          background: "rgba(10, 30, 45, 0.6)",
          padding: "16px 20px",
          borderRadius: "10px",
          border: "1px solid #16465d",
        }}
      >
        <p style={{ margin: 0 }}>
          <strong>Status:</strong>{" "}
          {broken
            ? "Hypothetical severance simulated"
            : active
              ? "Seismic waves propagating"
              : "Cable in situ"}
        </p>

        <p style={{ margin: 0 }}>
          <strong>Selected magnitude:</strong>{" "}
          {magnitude == null ? "N/A" : magnitude.toFixed(1)}
        </p>

        <p style={{ margin: 0 }}>
          <strong>Seismic depth:</strong>{" "}
          {depth == null ? "N/A" : `${depth.toFixed(2)} km`}
        </p>

        <p style={{ margin: 0 }}>
          <strong>Nearest cable distance:</strong>{" "}
          {distance == null ? "N/A" : `${distance.toFixed(2)} km`}
        </p>

        <p style={{ margin: 0 }}>
          <strong>Cable risk score:</strong>{" "}
          {riskScore == null ? "N/A" : `${riskScore.toFixed(1)} / 100`}
        </p>

        <p style={{ margin: 0 }}>
          <strong>Cable risk category:</strong>{" "}
          <span
            style={{
              color:
                riskCategory === "HIGH"
                  ? "#ff4d6d"
                  : riskCategory === "MODERATE"
                    ? "#ffbe0b"
                    : "#06d6a0",
              fontWeight: "bold",
            }}
          >
            {riskCategory || "UNKNOWN"}
          </span>
        </p>

        <p style={{ margin: 0 }}>
          <strong>Tsunami activity:</strong>{" "}
          {selectedEarthquake ? (
            selectedEarthquake.tsunami ? (
              <span style={{ color: "#ff4d6d", fontWeight: "bold" }}>
                YES (USGS Flagged · Sea-Surface Swell Modelled)
              </span>
            ) : (
              <span style={{ color: "#06d6a0" }}>
                NO (Nominal Sea Level · Baseline Modelled)
              </span>
            )
          ) : (
            "N/A"
          )}
        </p>

        <p style={{ margin: 0 }}>
          <strong>ShakeMap ground motion:</strong>{" "}
          {selectedEarthquake?.shakemap_available ? (
            <span style={{ color: "#25d9e8" }}>
              PGA {selectedEarthquake.pga != null ? `${selectedEarthquake.pga.toFixed(2)} %g` : "N/A"} · PGV {selectedEarthquake.pgv != null ? `${selectedEarthquake.pgv.toFixed(2)} cm/s` : "N/A"} · MMI {selectedEarthquake.mmi != null ? selectedEarthquake.mmi.toFixed(1) : "N/A"}
            </span>
          ) : (
            <span style={{ color: "#7fa8c0" }}>ShakeMap data unavailable</span>
          )}
        </p>
      </div>

      {/* Mandatory scientific disclaimer */}
      <p style={{ color: "#8bbac5", fontSize: "12px", marginTop: "14px", lineHeight: 1.6 }}>
        <strong>Simulation Disclaimer:</strong> All 3D visual representations,
        including ocean water surface waves, P-wave and S-wave wavefronts, tsunami swells,
        and cable vibration displacements, are <em>illustrative simulations</em> intended
        for situational awareness and operational risk comprehension. They do not constitute
        measured physical predictions, hydrodynamic Navier-Stokes solutions, or structural engineering
        failure determinations.
      </p>
    </section>
  );
}
