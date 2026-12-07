export interface AttachedCorpusAsset {
  id: string;
  filename: string;
  title: string;
  publicPath: string;
  medium: 'Python' | 'HTML / WebGL' | 'Markdown' | 'Specification / Text';
  genus:
    | 'Binary Ledger & Dyes'
    | 'Symplectic & Hamiltonian'
    | 'Cryptographic & Merkle'
    | '3D Spatial & Quantum Rose'
    | 'Optimization & Matrix';
  role: string;
  summary: string;
  labMode: 'html' | 'javascript' | 'markdown';
  defaultSelected: boolean;
}

export const ATTACHED_CORPUS_ASSETS: AttachedCorpusAsset[] = [
  {
    id: 'nexus-v62-dyes',
    filename: 'nexus_v6_2_hamiltonian_dyes_universal_binary_ledger_mesh.py',
    title: 'Nexus V6.2 — Hamiltonian Dyes & Universal Binary Ledger Mesh',
    publicPath:
      '/assets/aistudio/nexus_v6_2_hamiltonian_dyes_universal_binary_ledger_mesh_8e9cc24e.py',
    medium: 'Python',
    genus: 'Binary Ledger & Dyes',
    role: 'Universal Binary HDY2/2YDH Envelope, GF(2)^32 Two-Pass Dyes, Canonical SHA-256 Chained Ledger & 1-Byte Bit-Header Router',
    summary:
      'Implements 2-pass self-feed-forward Universal Binary Dye envelopes (HDY2/2YDH with CRC32), coprime high-prime split-stride permutation, 1-byte bit-header (P_shift, Δk) routing, and canonical chained SHA-256 verification.',
    labMode: 'markdown',
    defaultSelected: true,
  },
  {
    id: 'hamiltonian-singularity-html',
    filename: 'hamiltonian_singularity_seamless_neural_engine.html',
    title: 'Hamiltonian Singularity — Seamless Neural Engine (H = T + V)',
    publicPath:
      '/assets/aistudio/hamiltonian_singularity_seamless_neural_engine_db9bacf2_db9bacf2.html',
    medium: 'HTML / WebGL',
    genus: 'Symplectic & Hamiltonian',
    role: 'Interactive Phase-Space Trajectory Sandbox H(q, p) = T(p) + V(q) with 6 Computational Profiles',
    summary:
      'Real-time Hamiltonian phase-space trajectory visualizer (q vs p) with linear field modification, interactive symbolic equation inspector, and 6 domain profiles.',
    labMode: 'html',
    defaultSelected: true,
  },
  {
    id: 'omni-nexus-quantum-rose',
    filename: 'Omni_Nexus_Prime__Integrated_Weaviate___Quantum_Rose.html',
    title: 'Omni Nexus Prime — Weaviate & Three.js Quantum Rose',
    publicPath:
      '/assets/aistudio/Omni_Nexus_Prime__Integrated_Weaviate___Quantum_Rose__e2e1c657__1__e2e1c657.html',
    medium: 'HTML / WebGL',
    genus: '3D Spatial & Quantum Rose',
    role: '3D TorusKnot Rotor/Fourier Field, Mycelial Collapse & Cross-Encoding Switches (ae / Æ / æ / U BINARY)',
    summary:
      'Three.js Quantum Rose torus-knot manifold driven by Fourier rotor harmonics, interactive encoding toggles, and Adam/Eve Weaviate provenance schema.',
    labMode: 'html',
    defaultSelected: true,
  },
  {
    id: 'wilson-bookended-nfkd',
    filename: 'Wilson-Bookended_NFKD_80-Bit_BIP-39_Sanitization.txt',
    title: 'Wilson-Bookended NFKD & 80-Bit BIP-39 Sanitization Engine',
    publicPath:
      '/assets/aistudio/Wilson-Bookended_NFKD___80-Bit_BIP-39_Sanitizati_fcc2d436.txt',
    medium: 'Specification / Text',
    genus: 'Symplectic & Hamiltonian',
    role: 'Abelian SO(2) Wilson Loop Bookends, 2048-Word BIP-39 Barrel-Rivet Rotator & LaTeX/TikZ Symbolic Transencoder',
    summary:
      'Defines Abelian SO(2) → S¹ Wilson loop phase bookends, NFKD sanitization, 26-digit parity transcoding, and dual-side clip-safe 4B stride encasement with LaTeX output.',
    labMode: 'markdown',
    defaultSelected: true,
  },
  {
    id: 'memoryfabric-hypercube',
    filename: 'MemoryFabric_Audit_Auto-Mining_Solver_Hypercube.txt',
    title: 'MemoryFabric v4.5 — Auto-Mining Solver & 6-Face Hypercube Merkle Tree',
    publicPath:
      '/assets/aistudio/MemoryFabric_Audit__Auto-Mining_Solver___Hypercu_da3766ac.txt',
    medium: 'HTML / WebGL',
    genus: 'Cryptographic & Merkle',
    role: '32-Leaf 5-Tier SHA-256d Merkle Tree & 3× Duplicate 6-Face Cubes Converging to 4D Hypercube Core',
    summary:
      'Models 16-event 2X block streams into a 32-leaf 5-tier SHA-256d Merkle lattice with three replicated 6-face cubes converging into a 4D Hypercube anchor.',
    labMode: 'html',
    defaultSelected: true,
  },
  {
    id: 'rubik-solvant-vrp',
    filename: 'T_AdvancedModulesDashboard_Rubik_Solvant_VRP.txt',
    title: 'Advanced Modules — Physics VRP & 64×64 Rubik Solvant Matrix',
    publicPath: '/assets/aistudio/T_831f31ef.txt',
    medium: 'HTML / WebGL',
    genus: 'Optimization & Matrix',
    role: 'Lorentz-Hamiltonian VRP & 64×64 Rubik Solvant Prime Reduction (2^k ± r) with 4% Golden Angle Guard',
    summary:
      'Combines Lorentz-Hamiltonian + Helmholtz free-energy routing with a 64×64 Rubik Solvant matrix using prime reduction and Golden Angle–Pi corner conservation.',
    labMode: 'html',
    defaultSelected: false,
  },
  {
    id: 'nexus-v60-mesh',
    filename: 'nexus_v6_0_unified_mining_concurrent_i_o_mesh.py',
    title: 'Nexus V6.0 — Unified Mining & Concurrent I/O Mesh',
    publicPath:
      '/assets/aistudio/nexus_v6_0_unified_mining_concurrent_i_o_mesh_29fbb2e9.py',
    medium: 'Python',
    genus: 'Binary Ledger & Dyes',
    role: 'Predecessor Concurrent I/O Mesh, Bellman Dissipation Controller & ARX SHA-256 Midstate Solver',
    summary:
      'Predecessor Python runtime establishing concurrent I/O workers, Bellman dissipation resource scaling, and ARX midstate hashing.',
    labMode: 'markdown',
    defaultSelected: false,
  },
  {
    id: 'node13-merkle-seed',
    filename: 'Cryptographic_Extraction_Node_13_Merkle_Seed.md',
    title: 'Cryptographic Extraction — Node 13 & Master Merkle Seed',
    publicPath:
      '/assets/aistudio/Cryptographic_Extraction__Node_13___Merkle_Seed_cbd72e48_cbd72e48.md',
    medium: 'Markdown',
    genus: 'Cryptographic & Merkle',
    role: 'Read-Only Provenance Extraction for Node 13 (AUTO_HEAL_PAGESHOW) & Genesis Anchor Hashes',
    summary:
      'Documents read-only forensic extraction for Node 13, Master Merkle Root Seed (5bf3be6e…), Genesis Anchor (7d2ef9a1…), and Live Sealed Hash (5e61144d…).',
    labMode: 'markdown',
    defaultSelected: true,
  },
];

const corpusCache = new Map<string, string>();

export async function loadAttachedCorpusText(
  asset: AttachedCorpusAsset
): Promise<string> {
  const cached = corpusCache.get(asset.id);
  if (cached !== undefined) return cached;

  const res = await fetch(asset.publicPath);
  if (!res.ok) {
    throw new Error(`Failed to fetch ${asset.filename} (HTTP ${res.status})`);
  }
  const text = await res.text();
  corpusCache.set(asset.id, text);
  return text;
}

export async function loadSelectedAttachedCorpus(
  ids: string[]
): Promise<Array<{ asset: AttachedCorpusAsset; content: string }>> {
  const selected = ATTACHED_CORPUS_ASSETS.filter((a) => ids.includes(a.id));
  const results = await Promise.all(
    selected.map(async (asset) => {
      try {
        const content = await loadAttachedCorpusText(asset);
        return { asset, content };
      } catch {
        return {
          asset,
          content: `# ${asset.title}\n${asset.summary}\nRole: ${asset.role}`,
        };
      }
    })
  );
  return results;
}
