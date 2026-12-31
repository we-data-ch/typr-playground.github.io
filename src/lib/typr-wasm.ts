// Type definitions for TypR WASM module

import { stripCommentTypes, type BlockGraph } from './graph';
import type { GraphDiff } from './graph-diff';

export interface GraphResult {
  graph_json: string;
  has_errors: boolean;
  errors: string;
}

export interface GraphDiffResult {
  diff_json: string;
  old_graph_json: string;
  new_graph_json: string;
  has_errors: boolean;
  errors: string;
}

export interface CompileResult {
  r_code: string;
  type_annotations: string;
  generic_functions: string;
  has_errors: boolean;
  errors: string;
}

export interface TypeCheckResult {
  has_errors: boolean;
  errors: string;
}

export interface TypRWasmModule {
  default: () => Promise<void>;
  compile: (source: string) => CompileResult;
  typeCheck: (source: string) => TypeCheckResult;
  parse: (source: string) => string;
  transpile: (source: string) => string;
  compileMultiple: (filesJson: string) => CompileResult;
  semanticGraph: (source: string) => GraphResult;
  semanticGraphDiff: (oldSource: string, newSource: string) => GraphDiffResult;
}

let wasmModule: TypRWasmModule | null = null;

export async function initTypR(): Promise<void> {
  if (wasmModule) return;
  
  // Load WASM module dynamically from public folder
  // Use import.meta.env.BASE_URL to respect Vite's base path configuration
  const base = import.meta.env.BASE_URL || '/';
  const wasmUrl = new URL(`${base}wasm/typr_wasm.js`, window.location.origin).href;
  
  // Import the ES module
  const module = await import(/* @vite-ignore */ wasmUrl) as TypRWasmModule;
  await module.default();
  
  wasmModule = module;
}

export function isTypRReady(): boolean {
  return wasmModule !== null;
}

export function compileTypR(source: string): { rCode: string; errors: string | null; typeWarnings: string | null } {
  if (!wasmModule) {
    throw new Error('TypR compiler not initialized');
  }
  
  try {
    const result = wasmModule.compile(source);
    return {
      rCode: result.r_code,
      errors: null,
      typeWarnings: result.has_errors ? result.errors : null,
    };
  } catch (e) {
    return { rCode: '', errors: String(e), typeWarnings: null };
  }
}

export function typeCheckTypR(source: string): { hasErrors: boolean; errors: string } {
  if (!wasmModule) {
    return { hasErrors: true, errors: 'TypR compiler not initialized' };
  }
  
  try {
    const result = wasmModule.typeCheck(source);
    return { hasErrors: result.has_errors, errors: result.errors };
  } catch (e) {
    return { hasErrors: true, errors: String(e) };
  }
}

export function parseTypR(source: string): { ast: string; error: string | null } {
  if (!wasmModule) {
    throw new Error('TypR compiler not initialized');
  }
  
  try {
    const ast = wasmModule.parse(source);
    return { ast, error: null };
  } catch (e) {
    return { ast: '', error: String(e) };
  }
}

export function transpileTypR(source: string): { rCode: string; error: string | null } {
  if (!wasmModule) {
    throw new Error('TypR compiler not initialized');
  }
  
  try {
    const rCode = wasmModule.transpile(source);
    return { rCode, error: null };
  } catch (e) {
    return { rCode: '', error: String(e) };
  }
}

// Build the block-graph view of the source (`visualization_graph_v2.md`). Only built for source
// that type-checks (see semanticGraph's doc comment in typr-wasm's lib.rs); otherwise graph is
// null and errors carries the formatted type errors, same shape as typeCheckTypR.
export function semanticGraphTypR(
  source: string
): { graph: BlockGraph | null; hasErrors: boolean; errors: string } {
  if (!wasmModule) {
    return { graph: null, hasErrors: true, errors: 'TypR compiler not initialized' };
  }

  try {
    const result = wasmModule.semanticGraph(source);
    if (result.has_errors) {
      return { graph: null, hasErrors: true, errors: result.errors };
    }
    return { graph: stripCommentTypes(JSON.parse(result.graph_json) as BlockGraph), hasErrors: false, errors: '' };
  } catch (e) {
    return { graph: null, hasErrors: true, errors: String(e) };
  }
}

// Build and diff the block-graph views of two source versions (spec §12 étape 6), for the
// playground's Diff view. Same error convention as semanticGraphTypR: `graph`/`diff` are null
// whenever either side fails to type-check, and `errors` carries the formatted messages
// (prefixed `(old)`/`(new)` by the WASM side so both failures are visible at once).
export function semanticGraphDiffTypR(
  oldSource: string,
  newSource: string
): { diff: GraphDiff | null; oldGraph: BlockGraph | null; newGraph: BlockGraph | null; hasErrors: boolean; errors: string } {
  if (!wasmModule) {
    return { diff: null, oldGraph: null, newGraph: null, hasErrors: true, errors: 'TypR compiler not initialized' };
  }

  try {
    const result = wasmModule.semanticGraphDiff(oldSource, newSource);
    if (result.has_errors) {
      return { diff: null, oldGraph: null, newGraph: null, hasErrors: true, errors: result.errors };
    }
    return {
      diff: JSON.parse(result.diff_json) as GraphDiff,
      oldGraph: stripCommentTypes(JSON.parse(result.old_graph_json) as BlockGraph),
      newGraph: stripCommentTypes(JSON.parse(result.new_graph_json) as BlockGraph),
      hasErrors: false,
      errors: '',
    };
  } catch (e) {
    return { diff: null, oldGraph: null, newGraph: null, hasErrors: true, errors: String(e) };
  }
}

// Compile multiple files
export function compileMultipleTypR(
  files: Record<string, string>
): { rCode: string; errors: string | null; typeWarnings: string | null } {
  if (!wasmModule) {
    throw new Error('TypR compiler not initialized');
  }
  
  try {
    const result = wasmModule.compileMultiple(JSON.stringify(files));
    // Même convention que compileTypR : `has_errors` remonte dans typeWarnings
    // (l'appelant décide de bloquer ou juste d'avertir) — avant T5 ce champ
    // était avalé et un projet mal typé exécutait quand même du R.
    return { rCode: result.r_code, errors: null, typeWarnings: result.has_errors ? result.errors : null };
  } catch (e) {
    return { rCode: '', errors: String(e), typeWarnings: null };
  }
}
