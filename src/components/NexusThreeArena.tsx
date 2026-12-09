import React, { useCallback, useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  ChevronDown,
  ChevronUp,
  Compass,
  Gamepad2,
  Pause,
  Play,
  RotateCcw,
  Sparkles,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  ATTACHED_CORPUS_ASSETS,
  loadSelectedAttachedCorpus,
} from '../data/attachedCorpus';
import { GeneratedProjectFile, ScannedArtifact } from '../types/forensics';
import { seededPostJson } from '../utils/seededApiClient';
import {
  buildDefaultFfeeProcedure,
  compileFfeeToNotebookDoc,
  compileFfeeToStandaloneHtml,
  executeFfeeProcedureAsync,
  FfeeExecutionReport,
  FfeeProcedureModel,
  FfeeStage,
} from '../utils/ffeeHamiltonianEngine';
import { CompiledNotebookDoc } from '../utils/notebookCompiler';
import {
  openZenithBroadcastChannel,
  ZenithSilentDriftEngine,
  ZenithSilentDriftResult,
} from '../utils/zenithSeq2SeqChannel';
import { FfeeArenaStudioPanel, FfeePanelTab } from './FfeeArenaStudioPanel';

type ArenaMode = 'ffee' | 'game' | 'explorer';
type GamePhase = 'title' | 'playing' | 'paused' | 'victory' | 'gameover';
type LightingMood = 'slate' | 'amber' | 'enclave';

export interface NexusThreeArenaProps {
  artifacts?: ScannedArtifact[];
  projectFiles?: GeneratedProjectFile[];
  externalLabSeed?: { name: string; medium: string; content: string } | null;
  onCompileToNotebook?: (doc: CompiledNotebookDoc) => void;
  onOpenInCodeLab?: (title: string, htmlCode: string) => void;
  onVerifyInAiLab?: (verificationDossier: string) => void;
}

interface HudSnapshot {
  phase: GamePhase;
  score: number;
  shardsCollected: number;
  totalShards: number;
  integrity: number;
  empCooldown: number;
  lastShardName: string;
}

const SHARD_NAMES = [
  'Synapse.sparsebundle',
  'IRDatabase.sqlite',
  'GAIA_SOURCE_RECOVERY_V1',
  'Nexus_Core/bridge',
  'sovereign-link-bootstrap.sh',
  'ZENITH_LEDGER_HEAD',
];

const MAX_FFEE_STAGES = 10;
const FFT_BAR_COUNT = 16;

// Reusable scratch math objects (zero per-frame GC inside render loop)
const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _v4 = new THREE.Vector3();
const _mat4 = new THREE.Matrix4();
const _quat = new THREE.Quaternion();
const _scale = new THREE.Vector3();
const _color = new THREE.Color();
const _mouse = new THREE.Vector2();

function createProceduralGridTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#182230';
  ctx.fillRect(0, 0, 512, 512);

  for (let i = 0; i < 1400; i++) {
    const x = (i * 73) % 512;
    const y = (i * 197) % 512;
    ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.025)' : 'rgba(0,0,0,0.06)';
    ctx.fillRect(x, y, 6, 2);
  }

  ctx.strokeStyle = 'rgba(56, 189, 248, 0.16)';
  ctx.lineWidth = 2;
  for (let g = 0; g <= 512; g += 64) {
    ctx.beginPath();
    ctx.moveTo(g, 0);
    ctx.lineTo(g, 512);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, g);
    ctx.lineTo(512, g);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(28, 28);
  tex.anisotropy = maxAnisotropy;
  return tex;
}

function createContactShadowTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(64, 64, 8, 64, 64, 60);
  grad.addColorStop(0, 'rgba(0,0,0,0.62)');
  grad.addColorStop(0.55, 'rgba(0,0,0,0.22)');
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// 8-Part Composite Procedural Hero Model: Nexus Sovereign Core
function buildSovereignCoreGroup(
  isSoftwareGl: boolean,
  shadowTex: THREE.CanvasTexture
): {
  group: THREE.Group;
  parts: {
    basePlinth: THREE.Mesh;
    column: THREE.Mesh;
    innerRing: THREE.Mesh;
    outerRing: THREE.Mesh;
    dome: THREE.Mesh;
    beacon: THREE.Mesh;
    pylons: THREE.Mesh[];
  };
} {
  const group = new THREE.Group();

  const titaniumMat = new THREE.MeshPhysicalMaterial({
    color: 0x334155,
    metalness: 0.9,
    roughness: 0.22,
    clearcoat: 0.3,
  });
  const brushedBronzeMat = new THREE.MeshStandardMaterial({
    color: 0xb45309,
    metalness: 0.85,
    roughness: 0.28,
  });
  const matteObsidianMat = new THREE.MeshStandardMaterial({
    color: 0x0f172a,
    metalness: 0.2,
    roughness: 0.72,
  });
  const glassDomeMat = new THREE.MeshPhysicalMaterial({
    color: 0x38bdf8,
    metalness: 0.05,
    roughness: 0.08,
    transmission: isSoftwareGl ? 0 : 0.9,
    transparent: true,
    opacity: isSoftwareGl ? 0.35 : 1,
    ior: 1.52,
    thickness: 1.2,
    clearcoat: 1.0,
    depthWrite: false,
  });
  const coreEmissiveMat = new THREE.MeshStandardMaterial({
    color: 0x14b8a6,
    emissive: 0x0d9488,
    emissiveIntensity: 1.6,
    metalness: 0.1,
    roughness: 0.3,
  });

  const contactShadow = new THREE.Mesh(
    new THREE.PlaneGeometry(7.2, 7.2),
    new THREE.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      depthWrite: false,
      opacity: 0.55,
    })
  );
  contactShadow.rotation.x = -Math.PI / 2;
  contactShadow.position.y = 0.02;
  group.add(contactShadow);

  const hexShape = new THREE.Shape();
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    const x = Math.cos(a) * 2.4;
    const y = Math.sin(a) * 2.4;
    if (i === 0) hexShape.moveTo(x, y);
    else hexShape.lineTo(x, y);
  }
  hexShape.closePath();
  const plinthGeo = new THREE.ExtrudeGeometry(hexShape, {
    depth: 0.45,
    bevelEnabled: true,
    bevelThickness: 0.12,
    bevelSize: 0.12,
    bevelSegments: 3,
  });
  plinthGeo.rotateX(-Math.PI / 2);
  const basePlinth = new THREE.Mesh(plinthGeo, matteObsidianMat);
  basePlinth.position.y = 0.12;
  basePlinth.castShadow = true;
  basePlinth.receiveShadow = true;
  group.add(basePlinth);

  const lathePts = [
    new THREE.Vector2(0.01, 0),
    new THREE.Vector2(1.15, 0),
    new THREE.Vector2(0.85, 0.5),
    new THREE.Vector2(0.55, 1.4),
    new THREE.Vector2(0.9, 2.2),
    new THREE.Vector2(0.62, 2.7),
    new THREE.Vector2(0.01, 2.9),
  ];
  const column = new THREE.Mesh(new THREE.LatheGeometry(lathePts, 24), titaniumMat);
  column.position.y = 0.55;
  column.castShadow = true;
  group.add(column);

  const innerRing = new THREE.Mesh(
    new THREE.TorusGeometry(1.35, 0.09, 16, 48),
    brushedBronzeMat
  );
  innerRing.position.y = 2.6;
  innerRing.castShadow = true;
  group.add(innerRing);

  const outerRing = new THREE.Mesh(
    new THREE.TorusGeometry(1.75, 0.075, 16, 56),
    titaniumMat
  );
  outerRing.position.y = 2.6;
  outerRing.castShadow = true;
  group.add(outerRing);

  const dome = new THREE.Mesh(new THREE.OctahedronGeometry(0.92, 2), glassDomeMat);
  dome.position.y = 2.6;
  dome.renderOrder = 3;
  group.add(dome);

  const beacon = new THREE.Mesh(new THREE.OctahedronGeometry(0.38, 0), coreEmissiveMat);
  beacon.position.y = 2.6;
  group.add(beacon);

  const finShape = new THREE.Shape();
  finShape.moveTo(0, 0);
  finShape.lineTo(0.85, 0);
  finShape.lineTo(0.35, 2.1);
  finShape.lineTo(0, 1.85);
  finShape.closePath();
  const finGeo = new THREE.ExtrudeGeometry(finShape, {
    depth: 0.14,
    bevelEnabled: true,
    bevelThickness: 0.03,
    bevelSize: 0.03,
    bevelSegments: 2,
  });
  const pylons: THREE.Mesh[] = [];
  for (let i = 0; i < 4; i++) {
    const angle = (i / 4) * Math.PI * 2 + Math.PI / 4;
    const pylon = new THREE.Mesh(finGeo, i % 2 === 0 ? titaniumMat : brushedBronzeMat);
    pylon.position.set(Math.cos(angle) * 1.45, 0.55, Math.sin(angle) * 1.45);
    pylon.rotation.y = -angle;
    pylon.castShadow = true;
    group.add(pylon);
    pylons.push(pylon);
  }

  return {
    group,
    parts: { basePlinth, column, innerRing, outerRing, dome, beacon, pylons },
  };
}

// 4-Part Composite Procedural Binary Ledger Stage Node for FF-EE Hamiltonian Mesh
interface FfeeNodeRig {
  group: THREE.Group;
  crystal: THREE.Mesh;
  crystalMat: THREE.MeshStandardMaterial;
  eulerRing: THREE.Mesh;
  ringMat: THREE.MeshStandardMaterial;
  hitProxy: THREE.Mesh;
  stageIndex: number;
}

function buildFfeeStageNodeGroup(
  stageIndex: number,
  shadowTex: THREE.CanvasTexture
): FfeeNodeRig {
  const group = new THREE.Group();

  const shadow = new THREE.Mesh(
    new THREE.PlaneGeometry(2.6, 2.6),
    new THREE.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      depthWrite: false,
      opacity: 0.44,
    })
  );
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.04;
  group.add(shadow);

  // 1. Matte dark alloy hexagonal plinth
  const plinthMat = new THREE.MeshStandardMaterial({
    color: 0x1e293b,
    metalness: 0.45,
    roughness: 0.68,
  });
  const plinth = new THREE.Mesh(new THREE.CylinderGeometry(0.72, 0.92, 0.55, 6), plinthMat);
  plinth.position.y = 0.28;
  plinth.castShadow = true;
  plinth.receiveShadow = true;
  group.add(plinth);

  // 2. Metallic collar cradle
  const collarMat = new THREE.MeshStandardMaterial({
    color: 0x94a3b8,
    metalness: 0.88,
    roughness: 0.22,
  });
  const collar = new THREE.Mesh(new THREE.TorusGeometry(0.66, 0.06, 10, 24), collarMat);
  collar.rotation.x = Math.PI / 2;
  collar.position.y = 0.62;
  group.add(collar);

  // 3. Harmonic Binary Ledger Crystal Prism
  const crystalMat = new THREE.MeshStandardMaterial({
    color: 0x38bdf8,
    emissive: 0x0284c7,
    emissiveIntensity: 0.85,
    metalness: 0.28,
    roughness: 0.2,
  });
  const crystal = new THREE.Mesh(new THREE.OctahedronGeometry(0.56, 0), crystalMat);
  crystal.position.y = 1.65;
  crystal.castShadow = true;
  group.add(crystal);

  // 4. Orbiting Euler Phase Rotor Ring
  const ringMat = new THREE.MeshStandardMaterial({
    color: 0x2dd4bf,
    emissive: 0x0d9488,
    emissiveIntensity: 0.55,
    metalness: 0.72,
    roughness: 0.25,
  });
  const eulerRing = new THREE.Mesh(new THREE.TorusGeometry(0.86, 0.045, 10, 32), ringMat);
  eulerRing.position.y = 1.65;
  group.add(eulerRing);

  // Simplified invisible collision proxy for fast click/hover raycasting
  const hitProxy = new THREE.Mesh(
    new THREE.CylinderGeometry(1.05, 1.05, 2.7, 10),
    new THREE.MeshBasicMaterial({ visible: false })
  );
  hitProxy.position.y = 1.35;
  hitProxy.userData.ffeeStageIndex = stageIndex;
  group.add(hitProxy);

  return { group, crystal, crystalMat, eulerRing, ringMat, hitProxy, stageIndex };
}

// 6-Part Composite Procedural Player Craft: Enclave Recon Drone
function buildReconDroneGroup(shadowTex: THREE.CanvasTexture): {
  group: THREE.Group;
  ring: THREE.Mesh;
  empWave: THREE.Mesh;
} {
  const group = new THREE.Group();

  const hullMat = new THREE.MeshStandardMaterial({
    color: 0xe2e8f0,
    metalness: 0.72,
    roughness: 0.24,
  });
  const darkTrimMat = new THREE.MeshStandardMaterial({
    color: 0x1e293b,
    metalness: 0.35,
    roughness: 0.68,
  });
  const visorMat = new THREE.MeshStandardMaterial({
    color: 0x38bdf8,
    emissive: 0x0284c7,
    emissiveIntensity: 1.4,
    metalness: 0.2,
    roughness: 0.15,
  });

  const shadow = new THREE.Mesh(
    new THREE.PlaneGeometry(2.3, 2.3),
    new THREE.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      depthWrite: false,
      opacity: 0.45,
    })
  );
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.03;
  group.add(shadow);

  const delta = new THREE.Shape();
  delta.moveTo(0, 0.85);
  delta.lineTo(0.68, -0.55);
  delta.lineTo(0, -0.28);
  delta.lineTo(-0.68, -0.55);
  delta.closePath();
  const hullGeo = new THREE.ExtrudeGeometry(delta, {
    depth: 0.2,
    bevelEnabled: true,
    bevelThickness: 0.05,
    bevelSize: 0.05,
    bevelSegments: 2,
  });
  hullGeo.rotateX(-Math.PI / 2);
  const hull = new THREE.Mesh(hullGeo, hullMat);
  hull.position.y = 0.72;
  hull.castShadow = true;
  group.add(hull);

  const visor = new THREE.Mesh(new THREE.OctahedronGeometry(0.26, 1), visorMat);
  visor.scale.set(0.85, 0.55, 1.3);
  visor.position.set(0, 0.94, 0.12);
  group.add(visor);

  const nacelleGeo = new THREE.CylinderGeometry(0.11, 0.15, 0.62, 12);
  nacelleGeo.rotateX(Math.PI / 2);
  const leftNacelle = new THREE.Mesh(nacelleGeo, darkTrimMat);
  leftNacelle.position.set(-0.56, 0.72, -0.22);
  const rightNacelle = new THREE.Mesh(nacelleGeo, darkTrimMat);
  rightNacelle.position.set(0.56, 0.72, -0.22);
  group.add(leftNacelle, rightNacelle);

  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.82, 0.035, 10, 32), darkTrimMat);
  ring.rotation.x = Math.PI / 2;
  ring.position.y = 0.68;
  group.add(ring);

  const empWave = new THREE.Mesh(
    new THREE.RingGeometry(0.8, 1.05, 36),
    new THREE.MeshBasicMaterial({
      color: 0x2dd4bf,
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      depthWrite: false,
    })
  );
  empWave.rotation.x = -Math.PI / 2;
  empWave.position.y = 0.25;
  group.add(empWave);

  return { group, ring, empWave };
}

// 5-Part Composite Sentinel Patrol Hazard
function buildSentinelGroup(shadowTex: THREE.CanvasTexture): {
  group: THREE.Group;
  eyeMat: THREE.MeshStandardMaterial;
} {
  const group = new THREE.Group();
  const armorMat = new THREE.MeshStandardMaterial({
    color: 0x3f3f46,
    metalness: 0.82,
    roughness: 0.3,
  });
  const eyeMat = new THREE.MeshStandardMaterial({
    color: 0xf43f5e,
    emissive: 0xe11d48,
    emissiveIntensity: 1.2,
    metalness: 0.2,
    roughness: 0.25,
  });

  const shadow = new THREE.Mesh(
    new THREE.PlaneGeometry(1.9, 1.9),
    new THREE.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      depthWrite: false,
      opacity: 0.42,
    })
  );
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.03;
  group.add(shadow);

  const chassis = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.62, 0.65, 8), armorMat);
  chassis.position.y = 0.95;
  chassis.castShadow = true;
  group.add(chassis);

  const crown = new THREE.Mesh(new THREE.ConeGeometry(0.46, 0.42, 8), armorMat);
  crown.position.y = 1.48;
  group.add(crown);

  const eye = new THREE.Mesh(new THREE.SphereGeometry(0.22, 12, 12), eyeMat);
  eye.position.set(0, 1.0, 0.44);
  group.add(eye);

  const collar = new THREE.Mesh(new THREE.TorusGeometry(0.68, 0.055, 8, 24), eyeMat);
  collar.rotation.x = Math.PI / 2;
  collar.position.y = 0.78;
  group.add(collar);

  return { group, eyeMat };
}

function playSynthTone(
  audioCtxRef: React.MutableRefObject<AudioContext | null>,
  muted: boolean,
  freq: number,
  endFreq: number,
  duration: number,
  type: OscillatorType = 'triangle',
  gainPeak = 0.12
) {
  if (muted) return;
  try {
    if (!audioCtxRef.current) {
      audioCtxRef.current = new AudioContext();
    }
    const ctx = audioCtxRef.current;
    if (ctx.state === 'suspended') void ctx.resume();

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(Math.max(40, endFreq), ctx.currentTime + duration);
    gain.gain.setValueAtTime(0.001, ctx.currentTime);
    gain.gain.linearRampToValueAtTime(gainPeak, ctx.currentTime + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + duration);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + duration + 0.02);
  } catch {
    // Ignore autoplay restrictions
  }
}

export const NexusThreeArena: React.FC<NexusThreeArenaProps> = ({
  artifacts = [],
  projectFiles = [],
  externalLabSeed = null,
  onCompileToNotebook,
  onOpenInCodeLab,
  onVerifyInAiLab,
}) => {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const sfxCtxRef = useRef<AudioContext | null>(null);

  // Arena Mode & Dock Controls
  const [arenaMode, setArenaMode] = useState<ArenaMode>('ffee');
  const [dockVisible, setDockVisible] = useState(true);
  const [studioPanelExpanded, setStudioPanelExpanded] = useState(true);
  const [ffeeTab, setFfeeTab] = useState<FfeePanelTab>('present');
  const [lightingMood, setLightingMood] = useState<LightingMood>('enclave');
  const [explodeFactor, setExplodeFactor] = useState(0);
  const [muted, setMuted] = useState(false);
  const [webglError, setWebglError] = useState<string | null>(null);

  // FF-EE Universal Hamiltonian Mesh State
  const [procedure, setProcedure] = useState<FfeeProcedureModel>(() =>
    buildDefaultFfeeProcedure()
  );
  const [report, setReport] = useState<FfeeExecutionReport | null>(null);
  const [activeStageIdx, setActiveStageIdx] = useState(0);
  const [isFfeePlaying, setIsFfeePlaying] = useState(true);
  const [presentationMode, setPresentationMode] = useState(true);
  const [selectedCorpusIds, setSelectedCorpusIds] = useState<string[]>(() =>
    ATTACHED_CORPUS_ASSETS.filter((a) => a.defaultSelected).map((a) => a.id)
  );
  const [includeWorkspaceArtifacts, setIncludeWorkspaceArtifacts] = useState(true);
  const [focusPrompt, setFocusPrompt] = useState(
    'Organize the selected code and architectural files into functional genera, construct an interactive FF-EE Fast Fourier Euler-Enhanced Universal Hamiltonian Binary Ledger Mesh, and explain every stage visually for both technical and non-technical audiences.'
  );
  const [isSynthesizing, setIsSynthesizing] = useState(false);
  const [synthError, setSynthError] = useState<string | null>(null);

  // Game HUD State
  const [hud, setHud] = useState<HudSnapshot>({
    phase: 'title',
    score: 0,
    shardsCollected: 0,
    totalShards: SHARD_NAMES.length,
    integrity: 100,
    empCooldown: 0,
    lastShardName: '',
  });

  // Mutable refs for stable Three.js render loop (zero canvas rebuilds on UI changes)
  const modeRef = useRef<ArenaMode>('ffee');
  const phaseRef = useRef<GamePhase>('title');
  const moodRef = useRef<LightingMood>('enclave');
  const explodeRef = useRef<number>(0);
  const mutedRef = useRef<boolean>(false);
  const resetTriggerRef = useRef<boolean>(false);

  const procedureRef = useRef<FfeeProcedureModel>(procedure);
  const reportRef = useRef<FfeeExecutionReport | null>(null);
  const activeStageIdxRef = useRef<number>(0);
  const isFfeePlayingRef = useRef<boolean>(true);
  const ffeeRevisionRef = useRef<number>(1);
  const zenithTargetZRef = useRef<number>(0);
  const zenithCurrentZRef = useRef<number>(0);
  const [zenithDrift, setZenithDrift] = useState<ZenithSilentDriftResult | null>(null);

  modeRef.current = arenaMode;
  moodRef.current = lightingMood;
  explodeRef.current = explodeFactor;

  // 5-second reversed-input Seq2Seq silent drift pulse + BroadcastChannel("zenith") sync
  useEffect(() => {
    const engine = new ZenithSilentDriftEngine();
    const channel = openZenithBroadcastChannel((incoming) => {
      zenithTargetZRef.current += incoming.drift;
      setZenithDrift(incoming);
    });

    let active = true;
    const executeSilentPulse = async () => {
      const stages = procedureRef.current.stages;
      const stage = stages[activeStageIdxRef.current % Math.max(1, stages.length)];
      const seqContext = stage
        ? `${stage.label} ${stage.genus} ${stage.plainExplanation}`
        : undefined;
      const result = await engine.runSilent(seqContext, 'nexus-three-arena');
      if (!active) return;
      zenithTargetZRef.current += result.drift;
      setZenithDrift(result);
      channel.postResult(result);
    };

    const timerId = window.setInterval(() => {
      void executeSilentPulse();
    }, 5000);

    return () => {
      active = false;
      window.clearInterval(timerId);
      channel.close();
    };
  }, []);
  mutedRef.current = muted;
  procedureRef.current = procedure;
  reportRef.current = report;
  activeStageIdxRef.current = activeStageIdx;
  isFfeePlayingRef.current = isFfeePlaying;

  // Execute real FF-EE mathematical & cryptographic verification whenever procedure changes
  useEffect(() => {
    let cancelled = false;
    void executeFfeeProcedureAsync(procedure).then((res) => {
      if (cancelled) return;
      setReport(res);
      reportRef.current = res;
      ffeeRevisionRef.current += 1;
    });
    return () => {
      cancelled = true;
    };
  }, [procedure]);

  // If external seed arrives from Document & Code Lab, open Organizer tab cleanly
  useEffect(() => {
    if (externalLabSeed) {
      setArenaMode('ffee');
      setStudioPanelExpanded(true);
      setFfeeTab('organize');
      setFocusPrompt(
        `Include "${externalLabSeed.name}" from Document & Code Lab alongside selected reference assets, organize them by genus, and construct a live interactive FF-EE Universal Hamiltonian Binary Ledger Mesh.`
      );
    }
  }, [externalLabSeed]);

  // Guided Tour / Running Program auto-stepper in FF-EE mode
  useEffect(() => {
    if (arenaMode !== 'ffee' || !isFfeePlaying || !presentationMode) return;
    const count = Math.max(1, procedure.stages.length);
    const id = window.setInterval(() => {
      setActiveStageIdx((prev) => (prev + 1) % count);
    }, 3400);
    return () => window.clearInterval(id);
  }, [arenaMode, isFfeePlaying, presentationMode, procedure.stages.length]);

  const selectStageWithChime = useCallback((idx: number) => {
    const count = procedureRef.current.stages.length;
    if (count === 0) return;
    const wrapped = ((idx % count) + count) % count;
    setActiveStageIdx(wrapped);
    const stage = procedureRef.current.stages[wrapped];
    const baseFreq = 260 + (stage?.dominantFreq ?? 2) * 34;
    playSynthTone(sfxCtxRef, mutedRef.current, baseFreq, baseFreq * 1.18, 0.14, 'sine', 0.08);
  }, []);

  // Gemini FF-EE Organizer & Synthesizer
  const handleSynthesizeWithGemini = async () => {
    setIsSynthesizing(true);
    setSynthError(null);
    try {
      const loadedCorpus = await loadSelectedAttachedCorpus(selectedCorpusIds);
      const filesPayload: Array<{ name: string; medium: string; content: string }> =
        loadedCorpus.map(({ asset, content }) => ({
          name: asset.filename,
          medium: `${asset.medium} (${asset.genus})`,
          content: content.slice(0, 3200),
        }));

      if (externalLabSeed) {
        filesPayload.unshift({
          name: externalLabSeed.name,
          medium: `Document & Code Lab (${externalLabSeed.medium})`,
          content: externalLabSeed.content.slice(0, 3200),
        });
      }

      if (includeWorkspaceArtifacts) {
        projectFiles.slice(0, 3).forEach((pf) => {
          filesPayload.push({
            name: pf.path,
            medium: `xjterm (${pf.language})`,
            content: pf.content.slice(0, 2200),
          });
        });
        artifacts.slice(0, 3).forEach((art) => {
          filesPayload.push({
            name: art.path,
            medium: `Audited Artifact (${art.evidenceClass})`,
            content: `Path: ${art.path}\nSHA-256: ${art.sha256}\nSummary: ${art.excerptPreview ?? art.notes ?? ''}`.slice(
              0,
              2000
            ),
          });
        });
      }

      if (filesPayload.length === 0) {
        throw new Error('Select at least one reference corpus or workspace file first.');
      }

      const data = await seededPostJson<{
        stages?: Partial<FfeeStage>[];
        title?: string;
        subtitle?: string;
        plainLanguageStory?: string;
        condaDependencies?: string[];
        organizedGroups?: Array<{ genus: string; purpose: string; files: string[] }>;
      }>('/api/gemini/ffee-synthesize', {
        files: filesPayload,
        focusPrompt,
      });

      const rawStages = Array.isArray(data.stages) ? data.stages : [];
      if (rawStages.length === 0) {
        throw new Error('Gemini returned no executable procedure stages.');
      }

      const palette = [
        '#38bdf8',
        '#14b8a6',
        '#f59e0b',
        '#0ea5e9',
        '#a855f7',
        '#ec4899',
        '#10b981',
        '#22d3ee',
      ];

      const normalizedStages: FfeeStage[] = rawStages
        .slice(0, MAX_FFEE_STAGES)
        .map((st: Partial<FfeeStage>, idx: number) => ({
          id: String(st.id || `stage-${idx + 1}`).replace(/[^a-zA-Z0-9_-]/g, '-'),
          index: idx,
          label: String(st.label || `Stage ${idx + 1}`),
          role: String(st.role || 'Computational Stage'),
          genus: String(st.genus || 'Universal Mesh'),
          sourceFile: String(st.sourceFile || filesPayload[idx % filesPayload.length].name),
          plainExplanation: String(
            st.plainExplanation || 'Executes and verifies this step along the ledger mesh.'
          ),
          technicalDetail: String(st.technicalDetail || ''),
          mathEquation: String(st.mathEquation || 'H(q, p) = T(p) + V(q)'),
          pythonSnippet: String(st.pythonSnippet || 'state["ok"] = True'),
          jsSnippet: String(st.jsSnippet || 'state.ok = true;'),
          inputFromIds: Array.isArray(st.inputFromIds) ? st.inputFromIds.map(String) : [],
          dominantFreq: Math.max(1, Math.min(15, Math.round(Number(st.dominantFreq) || idx + 2))),
          eulerPhaseRad: Number.isFinite(Number(st.eulerPhaseRad))
            ? Number(st.eulerPhaseRad)
            : Number(((idx / Math.max(1, rawStages.length)) * Math.PI * 2).toFixed(2)),
          hamiltonianEnergy: Math.max(
            0.5,
            Math.min(2.4, Number(st.hamiltonianEnergy) || 1.1 + (idx % 3) * 0.3)
          ),
          binaryOp: String(st.binaryOp || `OP-${idx + 1}`).slice(0, 16),
          colorHex:
            typeof st.colorHex === 'string' && /^#[0-9a-fA-F]{6}$/.test(st.colorHex)
              ? st.colorHex
              : palette[idx % palette.length],
        }));

      const nextModel: FfeeProcedureModel = {
        id: `gemini-ffee-${Date.now().toString(36)}`,
        title: String(data.title || 'Gemini FF-EE Hamiltonian Mesh'),
        subtitle: String(
          data.subtitle || 'Synthesized from Document Lab & Reference Corpus via Gemini'
        ),
        plainLanguageStory: String(
          data.plainLanguageStory ||
            'Gemini organized your files into a live interactive 3D program verified across 6 computational mediums.'
        ),
        synthesizedBy: 'gemini',
        sourceFiles: filesPayload.map((f) => f.name),
        organizedGroups: Array.isArray(data.organizedGroups) ? data.organizedGroups : [],
        stages: normalizedStages,
        condaDependencies: Array.isArray(data.condaDependencies)
          ? data.condaDependencies.map(String)
          : ['numpy', 'scipy', 'matplotlib'],
      };

      setProcedure(nextModel);
      setActiveStageIdx(0);
      setIsFfeePlaying(true);
      setFfeeTab('present');
      playSynthTone(sfxCtxRef, mutedRef.current, 420, 840, 0.22, 'triangle', 0.14);
    } catch (err) {
      setSynthError(err instanceof Error ? err.message : 'FF-EE synthesis failed.');
    } finally {
      setIsSynthesizing(false);
    }
  };

  // Cross-workspace handoffs
  const handleCompileToNotebook = () => {
    if (!report || !onCompileToNotebook) return;
    const doc = compileFfeeToNotebookDoc(procedure, report);
    onCompileToNotebook(doc);
  };

  const handleOpenInCodeLab = () => {
    if (!report || !onOpenInCodeLab) return;
    const html = compileFfeeToStandaloneHtml(procedure, report);
    onOpenInCodeLab(`${procedure.title} (FF-EE Live HTML)`, html);
  };

  const handleVerifyInAiLab = () => {
    if (!report || !onVerifyInAiLab) return;
    const dossier = [
      `FF-EE Universal Hamiltonian Binary Ledger Mesh Verification Dossier`,
      `Title: ${procedure.title}`,
      `Synthesized By: ${procedure.synthesizedBy.toUpperCase()}`,
      `Genesis SHA-256: ${report.genesisHash}`,
      `Verified Chain Head SHA-256: ${report.headHash}`,
      `Chain Integrity: ${report.chainValid ? 'VERIFIED' : 'FAILED'}`,
      `HDY2/2YDH Binary Envelope Round-Trip: ${report.allHdy2Verified ? 'ALL PASSED' : 'CHECK'}`,
      `Coprime High-Prime Split-Stride Inverse: ${report.allCoprimeVerified ? 'ALL EXACT' : 'CHECK'}`,
      `Universal Hamiltonian Max ΔH Drift: ${report.hamiltonianDrift}`,
      `Cross-Medium Translatability Score: ${report.overallTranslatableScore}% (${report.mediumProofs.filter((m) => m.verified).length}/${report.mediumProofs.length} mediums verified)`,
      `Organized Source Files: ${procedure.sourceFiles.join(', ')}`,
      `Stages: ${procedure.stages.map((s, i) => `${i + 1}. ${s.label} [${s.binaryOp}]`).join(' -> ')}`,
      `Note: Core Fusion certification remains governed by independent primary-source SHA-256 verification.`,
    ].join('\n');
    onVerifyInAiLab(dossier);
  };

  const startMission = () => {
    resetTriggerRef.current = true;
    phaseRef.current = 'playing';
    setHud({
      phase: 'playing',
      score: 0,
      shardsCollected: 0,
      totalShards: SHARD_NAMES.length,
      integrity: 100,
      empCooldown: 0,
      lastShardName: '',
    });
    playSynthTone(sfxCtxRef, mutedRef.current, 320, 640, 0.18, 'triangle', 0.14);
  };

  const togglePause = () => {
    if (phaseRef.current === 'playing') {
      phaseRef.current = 'paused';
      setHud((h) => ({ ...h, phase: 'paused' }));
    } else if (phaseRef.current === 'paused') {
      phaseRef.current = 'playing';
      setHud((h) => ({ ...h, phase: 'playing' }));
    }
  };

  // Mount Three.js Scene ONCE (zero canvas tear-down on React state updates)
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = (() => {
      const probe = document.createElement('canvas').getContext('webgl2');
      if (!probe) return true;
      const ext = probe.getExtension('WEBGL_debug_renderer_info');
      const param = ext ? ext.UNMASKED_RENDERER_WEBGL : probe.RENDERER;
      const gpu = String(probe.getParameter(param));
      probe.getExtension('WEBGL_lose_context')?.loseContext();
      return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
    })();

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        powerPreference: 'high-performance',
      });
    } catch (err) {
      setWebglError(
        err instanceof Error ? err.message : 'WebGL2 is unavailable in this browser context.'
      );
      return;
    }

    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.1;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    const initW = container.clientWidth || window.innerWidth;
    const initH = container.clientHeight || 560;
    renderer.setSize(initW, initH);
    container.appendChild(renderer.domElement);

    const onContextLost = (e: Event) => {
      e.preventDefault();
      setWebglError('WebGL rendering context was interrupted. Reload or switch tabs to restore.');
    };
    const onContextRestored = () => {
      setWebglError(null);
    };
    renderer.domElement.addEventListener('webglcontextlost', onContextLost);
    renderer.domElement.addEventListener('webglcontextrestored', onContextRestored);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x041a1d);
    scene.fog = new THREE.FogExp2(0x041a1d, 0.017);

    const pmrem = new THREE.PMREMGenerator(renderer);
    const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTex;
    pmrem.dispose();

    const camera = new THREE.PerspectiveCamera(48, initW / initH, 0.1, 180);
    camera.position.set(0, 12.5, 19.5);

    // Three-point warm/cool studio lighting rig
    const hemiLight = new THREE.HemisphereLight(0x93c5fd, 0x1e293b, 0.95);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0x99f6e4, 2.2);
    keyLight.position.set(14, 22, 12);
    keyLight.castShadow = !isSoftwareGl;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.camera.left = -22;
    keyLight.shadow.camera.right = 22;
    keyLight.shadow.camera.top = 22;
    keyLight.shadow.camera.bottom = -22;
    keyLight.shadow.bias = -0.0005;
    keyLight.shadow.normalBias = 0.02;
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x38bdf8, 0.9);
    rimLight.position.set(-14, 10, -16);
    scene.add(rimLight);

    const maxAniso = renderer.capabilities.getMaxAnisotropy();
    const gridTex = createProceduralGridTexture(maxAniso);
    const shadowTex = createContactShadowTexture();

    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(160, 160),
      new THREE.MeshStandardMaterial({
        map: gridTex,
        roughness: 0.78,
        metalness: 0.18,
      })
    );
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    scene.add(ground);

    // InstancedMesh natural perimeter basalt outcrops
    const rockCount = 48;
    const rockGeo = new THREE.DodecahedronGeometry(1.4, 0);
    const rockMat = new THREE.MeshStandardMaterial({
      color: 0x334155,
      roughness: 0.86,
      metalness: 0.12,
    });
    const rocks = new THREE.InstancedMesh(rockGeo, rockMat, rockCount);
    rocks.receiveShadow = true;
    for (let i = 0; i < rockCount; i++) {
      const angle = (i / rockCount) * Math.PI * 2;
      const radius = 21 + (i % 5) * 3.4;
      const sx = 0.85 + ((i * 19) % 10) * 0.06;
      const sy = 1.1 + ((i * 31) % 12) * 0.14;
      const sz = 0.85 + ((i * 23) % 10) * 0.06;
      _v1.set(Math.cos(angle) * radius, sy * 0.6, Math.sin(angle) * radius);
      _quat.setFromEuler(new THREE.Euler(0, angle * 1.7, 0));
      _scale.set(sx, sy, sz);
      _mat4.compose(_v1, _quat, _scale);
      rocks.setMatrixAt(i, _mat4);
      _color.setHex(i % 3 === 0 ? 0x334155 : i % 3 === 1 ? 0x1e293b : 0x475569);
      rocks.setColorAt(i, _color);
    }
    rocks.instanceMatrix.needsUpdate = true;
    if (rocks.instanceColor) rocks.instanceColor.needsUpdate = true;
    rocks.computeBoundingSphere();
    scene.add(rocks);

    // Composite Hero Sovereign Core (shared across all 3 modes)
    const sovereignCore = buildSovereignCoreGroup(isSoftwareGl, shadowTex);
    scene.add(sovereignCore.group);

    // ── FF-EE UNIVERSAL HAMILTONIAN BINARY LEDGER MESH GROUP ──
    const ffeeGroup = new THREE.Group();
    scene.add(ffeeGroup);

    // 1. Dynamic FF-EE Hamiltonian Phase-Space Wave Manifold (custom BufferGeometry vertex updates)
    const waveSegs = 28;
    const waveGeo = new THREE.PlaneGeometry(24, 24, waveSegs, waveSegs);
    waveGeo.rotateX(-Math.PI / 2);
    const wavePosAttr = waveGeo.attributes.position as THREE.BufferAttribute;
    const waveVertCount = wavePosAttr.count;
    const waveBaseX = new Float32Array(waveVertCount);
    const waveBaseZ = new Float32Array(waveVertCount);
    const waveColors = new Float32Array(waveVertCount * 3);
    for (let i = 0; i < waveVertCount; i++) {
      waveBaseX[i] = wavePosAttr.getX(i);
      waveBaseZ[i] = wavePosAttr.getZ(i);
      waveColors[i * 3] = 0.08;
      waveColors[i * 3 + 1] = 0.55;
      waveColors[i * 3 + 2] = 0.72;
    }
    waveGeo.setAttribute('color', new THREE.BufferAttribute(waveColors, 3));

    const waveSurfaceMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.38,
      metalness: 0.42,
      transparent: true,
      opacity: 0.42,
      wireframe: true,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    const waveSurfaceMesh = new THREE.Mesh(waveGeo, waveSurfaceMat);
    waveSurfaceMesh.position.y = 0.34;
    ffeeGroup.add(waveSurfaceMesh);

    // 2. Quantum Rose Hamiltonian Crown (hovering above Sovereign Core in FF-EE mode)
    const quantumRoseGeo = new THREE.TorusKnotGeometry(1.18, 0.075, 72, 12, 3, 5);
    const quantumRoseMat = new THREE.MeshStandardMaterial({
      color: 0x2dd4bf,
      emissive: 0x0d9488,
      emissiveIntensity: 1.15,
      metalness: 0.78,
      roughness: 0.18,
    });
    const quantumRose = new THREE.Mesh(quantumRoseGeo, quantumRoseMat);
    quantumRose.position.y = 5.4;
    ffeeGroup.add(quantumRose);

    // 3. Pooled 4-Part Composite Stage Node Pillars (up to MAX_FFEE_STAGES)
    const ffeeNodeRigs: FfeeNodeRig[] = [];
    const ffeeClickProxies: THREE.Object3D[] = [];
    const ffeeNodePositions: THREE.Vector3[] = [];
    for (let i = 0; i < MAX_FFEE_STAGES; i++) {
      const rig = buildFfeeStageNodeGroup(i, shadowTex);
      ffeeGroup.add(rig.group);
      ffeeNodeRigs.push(rig);
      ffeeClickProxies.push(rig.hitProxy);
      ffeeNodePositions.push(new THREE.Vector3());
    }

    // 4. Binary Ledger Chain Conduits (LineSegments connecting consecutive stages + core spokes)
    const maxLineVerts = MAX_FFEE_STAGES * 4; // ring links + core coupling spokes
    const chainLinePositions = new Float32Array(maxLineVerts * 3);
    const chainLineGeo = new THREE.BufferGeometry();
    chainLineGeo.setAttribute('position', new THREE.BufferAttribute(chainLinePositions, 3));
    const chainLineMat = new THREE.LineBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.72,
    });
    const chainLines = new THREE.LineSegments(chainLineGeo, chainLineMat);
    ffeeGroup.add(chainLines);

    // 5. Live Execution Packet Orb traveling along the Binary Ledger Mesh
    const packetOrbMat = new THREE.MeshStandardMaterial({
      color: 0xfef08a,
      emissive: 0xf59e0b,
      emissiveIntensity: 2.2,
      metalness: 0.1,
      roughness: 0.15,
    });
    const packetOrb = new THREE.Mesh(new THREE.SphereGeometry(0.28, 16, 16), packetOrbMat);
    ffeeGroup.add(packetOrb);

    // 6. 3D Radix-2 FFT Harmonic Spectrum Ring (InstancedMesh of 16 metallic bars)
    const fftBarGeo = new THREE.BoxGeometry(0.42, 1.0, 0.42);
    const fftBarMat = new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: 0x0369a1,
      emissiveIntensity: 0.65,
      metalness: 0.75,
      roughness: 0.25,
    });
    const fftBarsMesh = new THREE.InstancedMesh(fftBarGeo, fftBarMat, FFT_BAR_COUNT);
    fftBarsMesh.frustumCulled = false;
    ffeeGroup.add(fftBarsMesh);

    let lastSyncedRevision = -1;
    const syncFfeeTopology = () => {
      const stages = procedureRef.current.stages;
      const count = Math.min(MAX_FFEE_STAGES, Math.max(1, stages.length));
      const ringRadius = 8.4;

      for (let i = 0; i < MAX_FFEE_STAGES; i++) {
        const rig = ffeeNodeRigs[i];
        if (i < count) {
          const st = stages[i];
          const angle = (i / count) * Math.PI * 2 - Math.PI / 2;
          const x = Math.cos(angle) * ringRadius;
          const z = Math.sin(angle) * ringRadius;
          rig.group.visible = true;
          rig.group.position.set(x, 0, z);
          ffeeNodePositions[i].set(x, 1.65, z);
          rig.crystalMat.color.set(st.colorHex);
          rig.crystalMat.emissive.set(st.colorHex);
          rig.ringMat.color.set(st.colorHex);
          rig.ringMat.emissive.set(st.colorHex);
        } else {
          rig.group.visible = false;
        }
      }

      // Rebuild ledger chain ring + core coupling lines
      let vIdx = 0;
      for (let i = 0; i < count; i++) {
        const a = ffeeNodePositions[i];
        const b = ffeeNodePositions[(i + 1) % count];
        // Ring edge
        chainLinePositions[vIdx++] = a.x;
        chainLinePositions[vIdx++] = a.y;
        chainLinePositions[vIdx++] = a.z;
        chainLinePositions[vIdx++] = b.x;
        chainLinePositions[vIdx++] = b.y;
        chainLinePositions[vIdx++] = b.z;
        // Core Hamiltonian spoke
        chainLinePositions[vIdx++] = a.x;
        chainLinePositions[vIdx++] = a.y;
        chainLinePositions[vIdx++] = a.z;
        chainLinePositions[vIdx++] = 0;
        chainLinePositions[vIdx++] = 2.6;
        chainLinePositions[vIdx++] = 0;
      }
      chainLineGeo.setDrawRange(0, count * 4);
      (chainLineGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
      chainLineGeo.computeBoundingSphere();
      lastSyncedRevision = ffeeRevisionRef.current;
    };
    syncFfeeTopology();

    // ── EXISTING GAME ENTITIES (100% preserved for 'game' mode) ──
    const gameGroup = new THREE.Group();
    scene.add(gameGroup);

    const playerDrone = buildReconDroneGroup(shadowTex);
    playerDrone.group.position.set(0, 0, 8);
    gameGroup.add(playerDrone.group);

    interface ShardEntity {
      name: string;
      mesh: THREE.Group;
      collected: boolean;
      basePos: THREE.Vector3;
    }
    const shardMat = new THREE.MeshStandardMaterial({
      color: 0x2dd4bf,
      emissive: 0x0d9488,
      emissiveIntensity: 1.5,
      metalness: 0.35,
      roughness: 0.2,
    });
    const shardRingMat = new THREE.MeshStandardMaterial({
      color: 0xf59e0b,
      metalness: 0.8,
      roughness: 0.25,
    });
    const shards: ShardEntity[] = SHARD_NAMES.map((name, i) => {
      const g = new THREE.Group();
      const angle = (i / SHARD_NAMES.length) * Math.PI * 2 + 0.35;
      const r = 10.5 + (i % 2) * 3.8;
      const crystal = new THREE.Mesh(new THREE.OctahedronGeometry(0.5, 0), shardMat);
      crystal.position.y = 1.05;
      const halo = new THREE.Mesh(new THREE.TorusGeometry(0.7, 0.04, 8, 24), shardRingMat);
      halo.rotation.x = Math.PI / 2;
      halo.position.y = 1.05;
      g.add(crystal, halo);
      const basePos = new THREE.Vector3(Math.cos(angle) * r, 0, Math.sin(angle) * r);
      g.position.copy(basePos);
      gameGroup.add(g);
      return { name, mesh: g, collected: false, basePos };
    });

    interface SentinelEntity {
      built: ReturnType<typeof buildSentinelGroup>;
      orbitAngle: number;
      orbitRadius: number;
      speed: number;
      stunTimer: number;
      telegraphTimer: number;
    }
    const sentinels: SentinelEntity[] = [0, 1, 2, 3].map((i) => {
      const built = buildSentinelGroup(shadowTex);
      const orbitAngle = (i / 4) * Math.PI * 2;
      const orbitRadius = 7.2 + (i % 2) * 5.2;
      built.group.position.set(
        Math.cos(orbitAngle) * orbitRadius,
        0,
        Math.sin(orbitAngle) * orbitRadius
      );
      gameGroup.add(built.group);
      return {
        built,
        orbitAngle,
        orbitRadius,
        speed: 0.48 + i * 0.09,
        stunTimer: 0,
        telegraphTimer: 0,
      };
    });

    const particleCount = 32;
    const particleGeo = new THREE.BoxGeometry(0.14, 0.14, 0.14);
    const particleMat = new THREE.MeshBasicMaterial({ color: 0x2dd4bf });
    const particlesMesh = new THREE.InstancedMesh(particleGeo, particleMat, particleCount);
    particlesMesh.frustumCulled = false;
    scene.add(particlesMesh);

    const pPos = Array.from({ length: particleCount }, () => new THREE.Vector3(0, -10, 0));
    const pVel = Array.from({ length: particleCount }, () => new THREE.Vector3());
    const pLife = new Float32Array(particleCount);

    const spawnBurst = (origin: THREE.Vector3, count = 14) => {
      let spawned = 0;
      for (let i = 0; i < particleCount && spawned < count; i++) {
        if (pLife[i] <= 0) {
          pPos[i].copy(origin).add(_v3.set(0, 0.9, 0));
          const a = (spawned / count) * Math.PI * 2;
          pVel[i].set(
            Math.cos(a) * (3 + Math.random() * 3),
            2.5 + Math.random() * 3,
            Math.sin(a) * (3 + Math.random() * 3)
          );
          pLife[i] = 0.55;
          spawned++;
        }
      }
    };

    // OrbitControls (used in both FF-EE Mesh & Explorer modes)
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.08;
    controls.maxPolarAngle = Math.PI / 2 - 0.08;
    controls.minDistance = 6;
    controls.maxDistance = 38;
    controls.target.set(0, 1.9, 0);

    // Interactive Raycasting for clicking 3D FF-EE stage nodes (throttled hover)
    const raycaster = new THREE.Raycaster();
    let lastHoverCheck = 0;
    let pointerDownX = 0;
    let pointerDownY = 0;

    const updateMouseFromEvent = (e: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      _mouse.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      _mouse.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    };

    const onPointerDown = (e: PointerEvent) => {
      pointerDownX = e.clientX;
      pointerDownY = e.clientY;
    };

    const onPointerUp = (e: PointerEvent) => {
      if (modeRef.current !== 'ffee') return;
      if (Math.hypot(e.clientX - pointerDownX, e.clientY - pointerDownY) > 6) return;
      updateMouseFromEvent(e);
      raycaster.setFromCamera(_mouse, camera);
      const count = Math.min(MAX_FFEE_STAGES, procedureRef.current.stages.length);
      const hits = raycaster.intersectObjects(ffeeClickProxies.slice(0, count), false);
      if (hits.length > 0) {
        const hitIdx = hits[0].object.userData.ffeeStageIndex;
        if (typeof hitIdx === 'number') {
          selectStageWithChime(hitIdx);
          spawnBurst(ffeeNodePositions[hitIdx], 10);
        }
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      if (modeRef.current !== 'ffee') {
        renderer.domElement.style.cursor = 'grab';
        return;
      }
      const now = performance.now();
      if (now - lastHoverCheck < 75) return;
      lastHoverCheck = now;
      updateMouseFromEvent(e);
      raycaster.setFromCamera(_mouse, camera);
      const count = Math.min(MAX_FFEE_STAGES, procedureRef.current.stages.length);
      const hits = raycaster.intersectObjects(ffeeClickProxies.slice(0, count), false);
      renderer.domElement.style.cursor = hits.length > 0 ? 'pointer' : 'grab';
    };

    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointerup', onPointerUp);
    renderer.domElement.addEventListener('pointermove', onPointerMove);

    // Keyboard Controls
    const heldKeys = new Set<string>();
    let empPressed = false;
    let empVisualTimer = 0;
    let empCooldown = 0;
    let invulnTimer = 0;
    let hitstopTimer = 0;
    let shakeIntensity = 0;
    let integrity = 100;
    let score = 0;
    let shardsCollected = 0;
    let currentExplode = 0;
    let elapsed = 0;
    let packetProgress = 0;
    const playerVel = new THREE.Vector3();

    const onKeyDown = (e: KeyboardEvent) => {
      const tag = document.activeElement?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      const key = e.key.toLowerCase();
      if (key === 'h') {
        setDockVisible((v) => !v);
        return;
      }
      if (key === 'escape') {
        if (phaseRef.current === 'playing' || phaseRef.current === 'paused') {
          togglePause();
        }
        return;
      }
      if (
        (key === 'enter' || key === ' ') &&
        phaseRef.current === 'title' &&
        modeRef.current === 'game'
      ) {
        e.preventDefault();
        startMission();
        return;
      }
      if (key === ' ' && phaseRef.current === 'playing' && modeRef.current === 'game') {
        e.preventDefault();
        empPressed = true;
      }
      heldKeys.add(key);
    };

    const onKeyUp = (e: KeyboardEvent) => {
      heldKeys.delete(e.key.toLowerCase());
    };
    const onBlur = () => {
      heldKeys.clear();
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);

    const onResize = () => {
      if (!container) return;
      const w = container.clientWidth || window.innerWidth;
      const h = container.clientHeight || 560;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    const resizeObserver = new ResizeObserver(onResize);
    resizeObserver.observe(container);

    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    const clock = new THREE.Clock();
    let frameId = 0;
    let disposed = false;

    const resetMissionEntities = () => {
      playerDrone.group.position.set(0, 0, 8.5);
      playerVel.set(0, 0, 0);
      integrity = 100;
      score = 0;
      shardsCollected = 0;
      empCooldown = 0;
      invulnTimer = 0;
      hitstopTimer = 0;
      shakeIntensity = 0;
      shards.forEach((s) => {
        s.collected = false;
        s.mesh.visible = true;
      });
      sentinels.forEach((st, i) => {
        st.orbitAngle = (i / 4) * Math.PI * 2;
        st.stunTimer = 0;
        st.telegraphTimer = 0;
      });
    };

    function afterDraw(cb: () => void) {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (disposed) return;
        const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 5);
    }

    function tick() {
      if (disposed) return;
      const rawDt = clock.getDelta();
      const dt = Math.min(rawDt, 0.05);
      elapsed += dt;

      if (resetTriggerRef.current) {
        resetTriggerRef.current = false;
        resetMissionEntities();
      }

      if (lastSyncedRevision !== ffeeRevisionRef.current) {
        syncFfeeTopology();
      }

      // Smooth Lighting Mood transition
      const mood = moodRef.current;
      const targetBgHex =
        mood === 'amber' ? 0x1c1917 : mood === 'enclave' ? 0x041a1d : 0x0f172a;
      _color.setHex(targetBgHex);
      (scene.background as THREE.Color).lerp(_color, 1 - Math.exp(-5 * dt));
      if (scene.fog instanceof THREE.FogExp2) {
        scene.fog.color.copy(scene.background as THREE.Color);
      }
      keyLight.color.setHex(
        mood === 'amber' ? 0xfde68a : mood === 'enclave' ? 0x99f6e4 : 0xfff1db
      );

      // Sovereign Core animation + Exploded View
      currentExplode = THREE.MathUtils.damp(currentExplode, explodeRef.current, 6, dt);
      sovereignCore.parts.innerRing.rotation.x = elapsed * 0.7;
      sovereignCore.parts.innerRing.rotation.y = elapsed * 0.45;
      sovereignCore.parts.outerRing.rotation.y = -elapsed * 0.52;
      sovereignCore.parts.outerRing.rotation.z = elapsed * 0.28;
      sovereignCore.parts.beacon.rotation.y = elapsed * 1.4;
      sovereignCore.parts.beacon.position.y =
        2.6 + Math.sin(elapsed * 2.2) * 0.14 + currentExplode * 2.2;
      sovereignCore.parts.dome.position.y = 2.6 + currentExplode * 1.4;
      sovereignCore.parts.innerRing.position.y = 2.6 + currentExplode * 0.9;
      sovereignCore.parts.outerRing.position.y = 2.6 + currentExplode * 0.5;
      sovereignCore.parts.pylons.forEach((p, idx) => {
        const angle = (idx / 4) * Math.PI * 2 + Math.PI / 4;
        const r = 1.45 + currentExplode * 1.8;
        p.position.set(Math.cos(angle) * r, 0.55 + currentExplode * 0.4, Math.sin(angle) * r);
      });

      const mode = modeRef.current;
      const isFfee = mode === 'ffee';
      const isExplorer = mode === 'explorer';

      ffeeGroup.visible = isFfee;
      gameGroup.visible = !isFfee && !isExplorer;
      controls.enabled = isFfee || isExplorer;

      if (isFfee) {
        controls.update();

        const stages = procedureRef.current.stages;
        const count = Math.min(MAX_FFEE_STAGES, Math.max(1, stages.length));
        const activeIdx = Math.min(count - 1, activeStageIdxRef.current);
        const activeStage = stages[activeIdx];
        const fftBins = reportRef.current?.fftBins;
        const waveTime = isFfeePlayingRef.current ? elapsed : elapsed * 0.15;

        // 1. Deform FF-EE Hamiltonian Wave Surface from real FFT modes + Euler phase e^{i(ωt+φ)}
        const activeFreq = activeStage?.dominantFreq ?? 3;
        const activePhase = activeStage?.eulerPhaseRad ?? 0;
        const activeEnergy = activeStage?.hamiltonianEnergy ?? 1.2;
        const posArr = wavePosAttr.array as Float32Array;
        const colAttr = waveGeo.attributes.color as THREE.BufferAttribute;
        const colArr = colAttr.array as Float32Array;

        for (let i = 0; i < waveVertCount; i++) {
          const x = waveBaseX[i];
          const z = waveBaseZ[i];
          const dist = Math.hypot(x, z);
          const radialFade = Math.exp(-dist * 0.085);
          const k1 = 0.28 * (activeFreq * 0.25 + 1);
          const w1 = Math.cos(dist * k1 - waveTime * 1.8 + activePhase);
          const w2 = Math.sin(x * 0.34 + waveTime * 1.1) * Math.cos(z * 0.34 - waveTime * 0.9);
          const yVal = (w1 * 0.65 + w2 * 0.35) * activeEnergy * 0.72 * radialFade;
          posArr[i * 3 + 1] = yVal;

          const normH = Math.max(0, Math.min(1, (yVal + 0.9) / 1.8));
          colArr[i * 3] = 0.08 + normH * 0.22;
          colArr[i * 3 + 1] = 0.35 + normH * 0.55;
          colArr[i * 3 + 2] = 0.55 + normH * 0.42;
        }
        wavePosAttr.needsUpdate = true;
        colAttr.needsUpdate = true;

        // 2. Animate Quantum Rose crown synced to active stage color & Euler angular rate
        if (activeStage) {
          _color.set(activeStage.colorHex);
          quantumRoseMat.color.lerp(_color, 1 - Math.exp(-6 * dt));
          quantumRoseMat.emissive.lerp(_color, 1 - Math.exp(-6 * dt));
        }
        quantumRose.rotation.x = waveTime * 0.55;
        quantumRose.rotation.y = waveTime * 0.85;
        zenithCurrentZRef.current = THREE.MathUtils.damp(
          zenithCurrentZRef.current,
          zenithTargetZRef.current,
          4.5,
          dt
        );
        quantumRose.rotation.z = zenithCurrentZRef.current;
        quantumRose.position.y = 5.3 + Math.sin(waveTime * 1.8) * 0.22 + currentExplode * 1.5;

        // 3. Animate Binary Ledger Stage Pillars (active node glows & elevates)
        for (let i = 0; i < count; i++) {
          const rig = ffeeNodeRigs[i];
          const st = stages[i];
          const isAct = i === activeIdx;
          const targetCrystalY = isAct
            ? 2.25 + Math.sin(waveTime * 3.4) * 0.16
            : 1.6 + Math.sin(waveTime * 2.0 + i) * 0.08;
          rig.crystal.position.y = THREE.MathUtils.damp(
            rig.crystal.position.y,
            targetCrystalY,
            8,
            dt
          );
          rig.crystal.rotation.y = waveTime * (isAct ? 2.4 : 0.9) + st.eulerPhaseRad;
          const targetScale = isAct ? 1.32 : 0.95;
          const nextScale = THREE.MathUtils.damp(rig.crystal.scale.x, targetScale, 8, dt);
          rig.crystal.scale.setScalar(nextScale);
          rig.crystalMat.emissiveIntensity = isAct ? 2.1 : 0.65;

          rig.eulerRing.position.y = rig.crystal.position.y;
          rig.eulerRing.rotation.x = waveTime * (0.6 + st.dominantFreq * 0.08) + st.eulerPhaseRad;
          rig.eulerRing.rotation.y = waveTime * 0.8;
          rig.ringMat.emissiveIntensity = isAct ? 1.6 : 0.4;
        }

        // 4. Animate Live Execution Packet Orb traveling along the chained ledger arc
        if (isFfeePlayingRef.current) {
          packetProgress = (packetProgress + dt * 0.55) % 1;
        }
        const fromPos = ffeeNodePositions[activeIdx];
        const toPos = ffeeNodePositions[(activeIdx + 1) % count];
        _v1.lerpVectors(fromPos, toPos, packetProgress);
        // Parabolic lift so packet arcs visibly between binary ledger pillars
        _v1.y += Math.sin(packetProgress * Math.PI) * 1.85;
        packetOrb.position.copy(_v1);

        // 5. Update 3D Radix-2 FFT Harmonic Spectrum Ring bars
        const fftRadius = 12.6;
        for (let k = 0; k < FFT_BAR_COUNT; k++) {
          const angle = (k / FFT_BAR_COUNT) * Math.PI * 2;
          const binMag = fftBins?.[k % (fftBins.length || 1)]?.magnitude ?? 0.2;
          const dynamicH = Math.max(
            0.35,
            Math.min(4.2, 0.4 + binMag * 6.5 * (0.82 + 0.18 * Math.sin(waveTime * 2.6 + k)))
          );
          _v4.set(Math.cos(angle) * fftRadius, dynamicH * 0.5 + 0.05, Math.sin(angle) * fftRadius);
          _quat.setFromEuler(new THREE.Euler(0, -angle, 0));
          _scale.set(1, dynamicH, 1);
          _mat4.compose(_v4, _quat, _scale);
          fftBarsMesh.setMatrixAt(k, _mat4);
        }
        fftBarsMesh.instanceMatrix.needsUpdate = true;
      } else if (isExplorer) {
        controls.update();
      } else {
        // 3D Game Mode (ZENITH Shard Recovery)
        shards.forEach((s, idx) => {
          if (!s.collected) {
            s.mesh.rotation.y = elapsed * 1.5 + idx;
            s.mesh.position.y = Math.sin(elapsed * 2.6 + idx) * 0.2;
          }
        });

        const phase = phaseRef.current;
        if (phase === 'title') {
          const camA = elapsed * 0.24;
          camera.position.set(
            Math.cos(camA) * 16.5,
            9.5 + Math.sin(elapsed * 0.4) * 1.2,
            Math.sin(camA) * 16.5
          );
          camera.lookAt(0, 2.0, 0);
        } else if (phase === 'playing') {
          if (hitstopTimer > 0) {
            hitstopTimer = Math.max(0, hitstopTimer - dt);
          } else {
            let mx = 0;
            let mz = 0;
            if (heldKeys.has('w') || heldKeys.has('arrowup')) mz -= 1;
            if (heldKeys.has('s') || heldKeys.has('arrowdown')) mz += 1;
            if (heldKeys.has('a') || heldKeys.has('arrowleft')) mx -= 1;
            if (heldKeys.has('d') || heldKeys.has('arrowright')) mx += 1;

            _v1.set(mx, 0, mz);
            if (_v1.lengthSq() > 0) _v1.normalize().multiplyScalar(11.5);
            playerVel.lerp(_v1, 1 - Math.exp(-10 * dt));
            playerDrone.group.position.addScaledVector(playerVel, dt);

            const distFromCenter = Math.hypot(
              playerDrone.group.position.x,
              playerDrone.group.position.z
            );
            if (distFromCenter > 17.5) {
              playerDrone.group.position.multiplyScalar(17.5 / distFromCenter);
            }
            if (distFromCenter < 3.2) {
              const push = 3.2 / Math.max(0.01, distFromCenter);
              playerDrone.group.position.x *= push;
              playerDrone.group.position.z *= push;
            }

            if (playerVel.lengthSq() > 0.2) {
              const targetYaw = Math.atan2(playerVel.x, playerVel.z);
              playerDrone.group.rotation.y = THREE.MathUtils.damp(
                playerDrone.group.rotation.y,
                targetYaw,
                10,
                dt
              );
            }
            playerDrone.ring.rotation.z += dt * 4.2;

            if (empCooldown > 0) empCooldown = Math.max(0, empCooldown - dt);
            if (empPressed && empCooldown <= 0) {
              empPressed = false;
              empCooldown = 4.0;
              empVisualTimer = 0.45;
              shakeIntensity = Math.max(shakeIntensity, 0.22);
              playSynthTone(sfxCtxRef, mutedRef.current, 540, 140, 0.26, 'sawtooth', 0.12);
              sentinels.forEach((st) => {
                const d = st.built.group.position.distanceTo(playerDrone.group.position);
                if (d < 7.2) {
                  st.stunTimer = 3.5;
                  score += 50;
                  spawnBurst(st.built.group.position, 10);
                }
              });
            }
            empPressed = false;

            if (empVisualTimer > 0) {
              empVisualTimer = Math.max(0, empVisualTimer - dt);
              const t = 1 - empVisualTimer / 0.45;
              playerDrone.empWave.scale.setScalar(1 + t * 6.5);
              (playerDrone.empWave.material as THREE.MeshBasicMaterial).opacity = (1 - t) * 0.75;
            } else {
              (playerDrone.empWave.material as THREE.MeshBasicMaterial).opacity = 0;
            }

            shards.forEach((s) => {
              if (!s.collected) {
                const d = s.mesh.position.distanceTo(playerDrone.group.position);
                if (d < 1.75) {
                  s.collected = true;
                  s.mesh.visible = false;
                  shardsCollected += 1;
                  score += 250;
                  hitstopTimer = 0.04;
                  spawnBurst(s.mesh.position, 16);
                  playSynthTone(sfxCtxRef, mutedRef.current, 480, 920, 0.2, 'triangle', 0.16);
                  const nextPhase: GamePhase =
                    shardsCollected >= shards.length ? 'victory' : 'playing';
                  phaseRef.current = nextPhase;
                  setHud({
                    phase: nextPhase,
                    score,
                    shardsCollected,
                    totalShards: shards.length,
                    integrity,
                    empCooldown: Number(empCooldown.toFixed(1)),
                    lastShardName: s.name,
                  });
                }
              }
            });

            if (invulnTimer > 0) invulnTimer = Math.max(0, invulnTimer - dt);
            sentinels.forEach((st) => {
              if (st.stunTimer > 0) {
                st.stunTimer = Math.max(0, st.stunTimer - dt);
                st.built.eyeMat.emissive.setHex(0x0ea5e9);
                st.built.group.rotation.y += dt * 7;
                return;
              }
              const distToPlayer = st.built.group.position.distanceTo(playerDrone.group.position);
              if (distToPlayer < 6.2) {
                st.telegraphTimer = Math.min(1, st.telegraphTimer + dt * 2.5);
                st.built.eyeMat.emissive.setHex(0xf43f5e);
                st.built.eyeMat.emissiveIntensity = 1.5 + st.telegraphTimer * 2.5;
                _v2.subVectors(playerDrone.group.position, st.built.group.position).normalize();
                st.built.group.position.addScaledVector(
                  _v2,
                  dt * (2.6 + st.telegraphTimer * 2.8)
                );
              } else {
                st.telegraphTimer = Math.max(0, st.telegraphTimer - dt * 2);
                st.built.eyeMat.emissive.setHex(0xe11d48);
                st.built.eyeMat.emissiveIntensity = 1.1;
                st.orbitAngle += dt * st.speed;
                _v2.set(
                  Math.cos(st.orbitAngle) * st.orbitRadius,
                  0,
                  Math.sin(st.orbitAngle) * st.orbitRadius
                );
                st.built.group.position.lerp(_v2, 1 - Math.exp(-3 * dt));
              }
              st.built.group.lookAt(
                playerDrone.group.position.x,
                0,
                playerDrone.group.position.z
              );

              if (distToPlayer < 1.35 && invulnTimer <= 0) {
                integrity = Math.max(0, integrity - 25);
                invulnTimer = 1.2;
                hitstopTimer = 0.055;
                shakeIntensity = 0.45;
                spawnBurst(playerDrone.group.position, 14);
                playSynthTone(sfxCtxRef, mutedRef.current, 180, 65, 0.28, 'sawtooth', 0.18);
                const nextPhase: GamePhase = integrity <= 0 ? 'gameover' : 'playing';
                phaseRef.current = nextPhase;
                setHud((h) => ({
                  ...h,
                  phase: nextPhase,
                  integrity,
                  score,
                  empCooldown: Number(empCooldown.toFixed(1)),
                }));
              }
            });
          }

          shakeIntensity = Math.max(0, shakeIntensity - dt * 1.8);
          const sx = (Math.random() - 0.5) * shakeIntensity;
          const sy = (Math.random() - 0.5) * shakeIntensity;
          _v2.set(
            playerDrone.group.position.x * 0.65 + sx,
            11.5 + sy,
            playerDrone.group.position.z + 11.5
          );
          camera.position.lerp(_v2, 1 - Math.exp(-5.5 * dt));
          camera.lookAt(
            playerDrone.group.position.x * 0.5,
            1.1,
            playerDrone.group.position.z * 0.5
          );
        }
      }

      // Pooled particles update
      for (let i = 0; i < particleCount; i++) {
        if (pLife[i] > 0) {
          pLife[i] = Math.max(0, pLife[i] - dt);
          pPos[i].addScaledVector(pVel[i], dt);
          pVel[i].y -= 9.5 * dt;
          const s = pLife[i] * 1.8;
          _scale.setScalar(s);
          _quat.identity();
          _mat4.compose(pPos[i], _quat, _scale);
          particlesMesh.setMatrixAt(i, _mat4);
        } else {
          _scale.setScalar(0.0001);
          _mat4.compose(_v3.set(0, -20, 0), _quat, _scale);
          particlesMesh.setMatrixAt(i, _mat4);
        }
      }
      particlesMesh.instanceMatrix.needsUpdate = true;

      renderer.render(scene, camera);

      if (isSoftwareGl) {
        afterDraw(tick);
      } else {
        frameId = requestAnimationFrame(tick);
      }
    }

    tick();

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      resizeObserver.disconnect();
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      renderer.domElement.removeEventListener('pointermove', onPointerMove);
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', onContextRestored);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
      controls.dispose();
      gridTex.dispose();
      shadowTex.dispose();
      envTex.dispose();
      rockGeo.dispose();
      rockMat.dispose();
      waveGeo.dispose();
      waveSurfaceMat.dispose();
      quantumRoseGeo.dispose();
      quantumRoseMat.dispose();
      chainLineGeo.dispose();
      chainLineMat.dispose();
      fftBarGeo.dispose();
      fftBarMat.dispose();
      particleGeo.dispose();
      particleMat.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, [selectStageWithChime]);

  return (
    <div className="relative flex-1 min-h-[620px] w-full overflow-hidden bg-slate-950 select-none">
      {/* Isolated WebGL Mount Container */}
      <div ref={mountRef} className="absolute inset-0 w-full h-full" />

      {/* Graceful WebGL Fallback Banner */}
      {webglError && (
        <div className="absolute inset-0 z-20 flex items-center justify-center bg-slate-950/95 p-6">
          <div className="max-w-md rounded-md border border-slate-700 bg-slate-900 p-5 text-center space-y-2">
            <div className="font-display text-sm font-semibold text-teal-300">
              3D Enclave Viewport Notice
            </div>
            <p className="text-xs text-slate-300">{webglError}</p>
          </div>
        </div>
      )}

      {/* Minimal Top Perimeter HUD (solid rgba surfaces, zero backdrop-filter) */}
      <div className="pointer-events-none absolute top-4 left-4 right-4 z-10 flex items-start justify-between gap-4">
        <div
          className="pointer-events-auto px-3.5 py-2 rounded-md border border-slate-700/80 text-slate-100 max-w-md"
          style={{ backgroundColor: 'rgba(11, 18, 32, 0.90)' }}
        >
          <div className="font-display text-xs font-semibold tracking-wide text-teal-300">
            NEXUS 3D ENCLAVE ARENA
          </div>
          <div className="text-[11px] font-mono text-slate-300 truncate">
            {arenaMode === 'ffee'
              ? procedure.title
              : arenaMode === 'game'
                ? 'ZENITH Shard Recovery Mission'
                : 'Sovereign Core 3D Explorer'}
          </div>
        </div>

        {/* FF-EE Live Telemetry Strip */}
        {arenaMode === 'ffee' && (
          <div
            className="pointer-events-auto flex items-center gap-3 px-3.5 py-2 rounded-md border border-slate-700/80 font-mono text-[11px] text-slate-100 tabular-nums"
            style={{ backgroundColor: 'rgba(11, 18, 32, 0.90)' }}
          >
            <div>
              <span className="text-slate-400 mr-1">STAGE</span>
              <span className="text-teal-300 font-semibold">
                {activeStageIdx + 1}/{procedure.stages.length}
              </span>
            </div>
            {report && (
              <>
                <div className="hidden sm:block">
                  <span className="text-slate-400 mr-1">MEDIUMS</span>
                  <span className="text-emerald-300 font-semibold">
                    {report.mediumProofs.filter((m) => m.verified).length}/
                    {report.mediumProofs.length}
                  </span>
                </div>
                <div className="hidden md:block">
                  <span className="text-slate-400 mr-1">HEAD</span>
                  <span className="text-sky-300">{report.headHash.slice(0, 10)}…</span>
                </div>
              </>
            )}
            {zenithDrift && (
              <div
                className="hidden lg:block"
                title={`BroadcastChannel("zenith") · cos=${zenithDrift.cosineSimilarity} · reversed: ${zenithDrift.reversedPreview.join(' ')}`}
              >
                <span className="text-slate-400 mr-1">ZENITH Z</span>
                <span className="text-amber-300">
                  {zenithDrift.cumulativeDrift >= 0 ? '+' : ''}
                  {zenithDrift.cumulativeDrift.toFixed(3)} rad
                </span>
              </div>
            )}
            <button
              type="button"
              onClick={() => setIsFfeePlaying((p) => !p)}
              className="p-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer"
              aria-label="Play or pause FF-EE program"
            >
              {isFfeePlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
            </button>
          </div>
        )}

        {/* Game Telemetry Strip */}
        {arenaMode === 'game' && hud.phase !== 'title' && (
          <div
            className="pointer-events-auto flex items-center gap-4 px-4 py-2 rounded-md border border-slate-700/80 font-mono text-xs text-slate-100 tabular-nums"
            style={{ backgroundColor: 'rgba(11, 18, 32, 0.90)' }}
          >
            <div>
              <span className="text-slate-400 mr-1.5">SHARDS</span>
              <span className="text-teal-300 font-semibold">
                {hud.shardsCollected}/{hud.totalShards}
              </span>
            </div>
            <div>
              <span className="text-slate-400 mr-1.5">INTEGRITY</span>
              <span
                className={
                  hud.integrity <= 25
                    ? 'text-rose-400 font-semibold'
                    : 'text-emerald-300 font-semibold'
                }
              >
                {hud.integrity}%
              </span>
            </div>
            <div>
              <span className="text-slate-400 mr-1.5">SCORE</span>
              <span className="text-amber-300 font-semibold">{hud.score}</span>
            </div>
            <button
              type="button"
              onClick={togglePause}
              className="p-1 text-slate-300 hover:text-white cursor-pointer"
              aria-label="Pause or resume"
            >
              {hud.phase === 'paused' ? (
                <Play className="w-3.5 h-3.5" />
              ) : (
                <Pause className="w-3.5 h-3.5" />
              )}
            </button>
          </div>
        )}
      </div>

      {/* Last Recovered Shard Toast (Game mode) */}
      {arenaMode === 'game' && hud.phase === 'playing' && hud.lastShardName && (
        <div
          className="pointer-events-none absolute top-20 left-1/2 -translate-x-1/2 z-10 px-3 py-1 rounded border border-teal-500/50 font-mono text-[11px] text-teal-200"
          style={{ backgroundColor: 'rgba(11, 18, 32, 0.90)' }}
        >
          Recovered: {hud.lastShardName}
        </div>
      )}

      {/* Game Shell Title Screen Overlay */}
      {arenaMode === 'game' && hud.phase === 'title' && (
        <div className="pointer-events-none absolute inset-0 z-10 flex flex-col items-center justify-center p-6">
          <div
            className="pointer-events-auto max-w-md w-full rounded-md border border-slate-700/90 p-6 text-center space-y-4"
            style={{ backgroundColor: 'rgba(11, 18, 32, 0.92)' }}
          >
            <svg
              viewBox="0 0 320 68"
              className="w-64 h-auto mx-auto"
              role="img"
              aria-label="ZENITH Enclave Recovery"
            >
              <polygon
                points="28,10 46,20 46,40 28,50 10,40 10,20"
                fill="none"
                stroke="#2dd4bf"
                strokeWidth="2.5"
              />
              <polygon points="28,19 37,24 37,36 28,41 19,36 19,24" fill="#0d9488" />
              <text
                x="62"
                y="31"
                fill="#f8fafc"
                fontFamily="Plus Jakarta Sans, sans-serif"
                fontWeight="700"
                fontSize="21"
              >
                ZENITH ENCLAVE
              </text>
              <text
                x="63"
                y="49"
                fill="#94a3b8"
                fontFamily="JetBrains Mono, monospace"
                fontSize="10"
                letterSpacing="2.2"
              >
                SHARD RECOVERY ARENA
              </text>
            </svg>
            <p className="text-xs text-slate-300 leading-relaxed">
              Pilot the Recon Drone to recover all {SHARD_NAMES.length} encrypted ZENITH source
              shards while evading Sentinel patrols. Use <strong className="text-white">WASD</strong>{' '}
              or <strong className="text-white">Arrow Keys</strong> to fly and{' '}
              <strong className="text-white">Space</strong> to fire an EMP stun pulse.
            </p>
            <button
              type="button"
              onClick={startMission}
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-xs font-semibold bg-teal-600 hover:bg-teal-500 text-white rounded-md cursor-pointer"
            >
              <Play className="w-4 h-4" />
              <span>Launch Recovery Mission</span>
            </button>
          </div>
        </div>
      )}

      {/* Game Pause / Victory / Game Over Overlays */}
      {arenaMode === 'game' &&
        (hud.phase === 'paused' || hud.phase === 'victory' || hud.phase === 'gameover') && (
          <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center p-6">
            <div
              className="pointer-events-auto max-w-sm w-full rounded-md border border-slate-700 p-6 text-center space-y-4"
              style={{ backgroundColor: 'rgba(11, 18, 32, 0.94)' }}
            >
              <h3 className="font-display text-lg font-bold text-white">
                {hud.phase === 'victory'
                  ? 'All ZENITH Shards Recovered'
                  : hud.phase === 'gameover'
                    ? 'Recon Drone Hull Breached'
                    : 'Mission Paused'}
              </h3>
              <div className="font-mono text-xs text-slate-300 tabular-nums">
                Shards: {hud.shardsCollected}/{hud.totalShards} · Score: {hud.score}
              </div>
              <div className="flex items-center justify-center gap-2">
                {hud.phase === 'paused' && (
                  <button
                    type="button"
                    onClick={togglePause}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-teal-600 hover:bg-teal-500 text-white rounded-md cursor-pointer"
                  >
                    <Play className="w-3.5 h-3.5" />
                    <span>Resume</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={startMission}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-slate-800 hover:bg-slate-700 text-white rounded-md cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Restart</span>
                </button>
              </div>
            </div>
          </div>
        )}

      {/* Unified Collapsible Bottom Control Dock (Zero Mid-Screen Occlusion) */}
      <div className="pointer-events-none absolute bottom-3 left-1/2 -translate-x-1/2 z-10 w-[min(1040px,96%)] flex flex-col items-center gap-1.5">
        <div className="pointer-events-auto flex items-center gap-2">
          <button
            type="button"
            onClick={() => setDockVisible((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3 py-1 text-[11px] font-mono text-slate-200 border border-slate-700/80 rounded-md cursor-pointer"
            style={{ backgroundColor: 'rgba(11, 18, 32, 0.90)' }}
          >
            {dockVisible ? (
              <>
                <ChevronDown className="w-3.5 h-3.5" />
                <span>Hide Controls (H)</span>
              </>
            ) : (
              <>
                <ChevronUp className="w-3.5 h-3.5" />
                <span>Show Controls (H)</span>
              </>
            )}
          </button>

          {dockVisible && arenaMode === 'ffee' && (
            <button
              type="button"
              onClick={() => setStudioPanelExpanded((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3 py-1 text-[11px] font-mono text-teal-300 border border-slate-700/80 rounded-md cursor-pointer"
              style={{ backgroundColor: 'rgba(11, 18, 32, 0.90)' }}
            >
              {studioPanelExpanded ? (
                <>
                  <ChevronDown className="w-3.5 h-3.5" />
                  <span>Minimize FF-EE Panel (Full 3D)</span>
                </>
              ) : (
                <>
                  <ChevronUp className="w-3.5 h-3.5" />
                  <span>Expand FF-EE Studio Panel</span>
                </>
              )}
            </button>
          )}
        </div>

        {dockVisible && arenaMode === 'ffee' && studioPanelExpanded && (
          <div className="pointer-events-auto w-full">
            <FfeeArenaStudioPanel
              procedure={procedure}
              report={report}
              activeStageIndex={activeStageIdx}
              isPlaying={isFfeePlaying}
              presentationMode={presentationMode}
              activeTab={ffeeTab}
              selectedCorpusIds={selectedCorpusIds}
              includeWorkspaceArtifacts={includeWorkspaceArtifacts}
              focusPrompt={focusPrompt}
              isSynthesizing={isSynthesizing}
              synthError={synthError}
              artifacts={artifacts}
              projectFiles={projectFiles}
              onChangeTab={setFfeeTab}
              onSelectStage={selectStageWithChime}
              onTogglePlay={() => setIsFfeePlaying((p) => !p)}
              onTogglePresentationMode={() => setPresentationMode((m) => !m)}
              onStepStage={(delta) => selectStageWithChime(activeStageIdx + delta)}
              onToggleCorpusId={(id) =>
                setSelectedCorpusIds((prev) =>
                  prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
                )
              }
              onToggleIncludeWorkspace={() => setIncludeWorkspaceArtifacts((v) => !v)}
              onChangeFocusPrompt={setFocusPrompt}
              onSynthesizeWithGemini={handleSynthesizeWithGemini}
              onResetDefaultProcedure={() => {
                setProcedure(buildDefaultFfeeProcedure());
                setActiveStageIdx(0);
                setSynthError(null);
              }}
              onCompileToNotebook={handleCompileToNotebook}
              onOpenInCodeLab={handleOpenInCodeLab}
              onVerifyInAiLab={handleVerifyInAiLab}
            />
          </div>
        )}

        {dockVisible && (
          <div
            className="pointer-events-auto w-full flex flex-wrap items-center justify-between gap-3 px-3.5 py-2 rounded-md border border-slate-700/80 text-xs text-slate-200"
            style={{ backgroundColor: 'rgba(11, 18, 32, 0.92)' }}
          >
            {/* Mode Switcher */}
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setArenaMode('ffee')}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-medium cursor-pointer ${
                  arenaMode === 'ffee'
                    ? 'bg-teal-600 text-white'
                    : 'bg-slate-800 text-slate-300 hover:text-white'
                }`}
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>FF-EE Mesh</span>
              </button>
              <button
                type="button"
                onClick={() => setArenaMode('game')}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-medium cursor-pointer ${
                  arenaMode === 'game'
                    ? 'bg-teal-600 text-white'
                    : 'bg-slate-800 text-slate-300 hover:text-white'
                }`}
              >
                <Gamepad2 className="w-3.5 h-3.5" />
                <span>3D Game</span>
              </button>
              <button
                type="button"
                onClick={() => setArenaMode('explorer')}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-medium cursor-pointer ${
                  arenaMode === 'explorer'
                    ? 'bg-teal-600 text-white'
                    : 'bg-slate-800 text-slate-300 hover:text-white'
                }`}
              >
                <Compass className="w-3.5 h-3.5" />
                <span>Explorer</span>
              </button>
            </div>

            {/* Exploded View Slider */}
            <label className="flex items-center gap-2 text-[11px] font-mono text-slate-300">
              <span>CORE EXPLODE</span>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={explodeFactor}
                onChange={(e) => setExplodeFactor(Number(e.target.value))}
                className="w-20 accent-teal-400 cursor-pointer"
              />
            </label>

            {/* Lighting Presets */}
            <div className="flex items-center gap-1">
              {(['enclave', 'slate', 'amber'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setLightingMood(m)}
                  className={`px-2 py-1 rounded text-[11px] font-mono uppercase cursor-pointer ${
                    lightingMood === m
                      ? 'bg-slate-100 text-slate-900 font-semibold'
                      : 'bg-slate-800 text-slate-300 hover:text-white'
                  }`}
                >
                  {m}
                </button>
              ))}
            </div>

            {/* Click Hint + Mute Toggle */}
            <div className="flex items-center gap-2">
              {arenaMode === 'ffee' && (
                <span className="hidden xl:inline text-[11px] font-mono text-slate-400">
                  Drag to orbit · Click any 3D pillar to inspect stage
                </span>
              )}
              <button
                type="button"
                onClick={() => setMuted((v) => !v)}
                className="p-1.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer"
                aria-label={muted ? 'Unmute audio' : 'Mute audio'}
              >
                {muted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
