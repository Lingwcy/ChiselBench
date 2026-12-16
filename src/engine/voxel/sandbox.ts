import vm from "node:vm";
import { VoxelAPI, DEFAULT_VOXEL_CONFIG } from "./api/index.ts";
import type { VoxelSandboxConfig } from "./api/index.ts";
import { defaultMaterialRegistry, MaterialRegistry } from "./materials.ts";
import type {
  BoundingBox,
  CanvasSnapshot,
  VoxelNode,
  VoxelSceneEntry,
  VoxelStats,
} from "../shared/voxel.ts";

export type VoxelSandboxOptions = Partial<VoxelSandboxConfig> & {
  readonly timeoutMs?: number;
  readonly materialRegistry?: MaterialRegistry;
  /** Automatically run compile-time Minecraft physics & block-state repair pass after script execution (default true). */
  readonly autoPhysicsRepair?: boolean;
};

export type VoxelExecutionResult = {
  readonly rawScript: string;
  readonly voxels: VoxelNode[];
  readonly entries: VoxelSceneEntry[];
  readonly bbox: BoundingBox;
  readonly canvas: CanvasSnapshot;
  readonly stats: VoxelStats;
  readonly logs: string[];
};

const FORBIDDEN_PATTERNS: ReadonlyArray<{ readonly pattern: RegExp; readonly label: string }> = [
  { pattern: /\bprocess\s*\.\s*(?:env|exit|kill|binding|dlopen|mainModule)\b/, label: "process.*" },
  { pattern: /\brequire\s*\(/, label: "require()" },
  { pattern: /\bimport\s*\(/, label: "dynamic import()" },
  { pattern: /\bglobalThis\b/, label: "globalThis" },
  { pattern: /\beval\s*\(/, label: "eval()" },
  { pattern: /\bnew\s+Function\b/, label: "new Function()" },
  { pattern: /\bfetch\s*\(/, label: "fetch()" },
  { pattern: /\bsetTimeout\s*\(/, label: "setTimeout()" },
  { pattern: /\bsetInterval\s*\(/, label: "setInterval()" },
  { pattern: /while\s*\(\s*true\s*\)/, label: "while(true)" },
  { pattern: /for\s*\(\s*;\s*;\s*\)/, label: "for(;;)" },
];

const PUBLIC_VOXEL_METHODS = [
  // Core & coordinates
  "setElementName",
  "setOffset",
  "resetOffset",
  "placeBlock",
  "erase",
  "getBlock",
  "clear",
  "noise",
  "coherentNoise",
  "fbmNoise",
  // Primitives
  "fill",
  "eraseFill",
  "drawLine",
  "drawCurve",
  "drawBezierCurve",
  // Shapes & architecture
  "drawBox",
  "drawSphere",
  "drawEllipsoid",
  "drawCylinder",
  "drawCone",
  "drawCircle",
  "drawArch",
  "drawTriangle",
  "drawQuad",
  "drawRegularPolygon",
  "drawDome",
  "drawTorus",
  // Interiors
  "drawTable",
  "drawChair",
  "drawShelf",
  "drawWindow",
  "drawSpiralStairs",
  // Transformations & patterns
  "replaceMaterial",
  "copyRegion",
  "mirrorRegion",
  "rotateRegion",
  "repeatLine",
  "repeatGrid",
  "repeatRotate",
  "extrude",
  "drawPattern",
  "scatter",
  "applyPattern",
  "getNormal",
  // Phase 1-3 Math, Curves, Shading & Physics convenience methods
  "voxelizeSdf",
  "sweepSpline",
  "decorateSpline",
  "weather",
  "autoLight",
  "repairPhysics",
] as const;

const PUBLIC_VOXEL_NAMESPACES = ["sdf", "curves", "shade", "arch", "terrain", "flora"] as const;

const TOP_LEVEL_ALIASES = [
  "setElementName",
  "setOffset",
  "resetOffset",
  "placeBlock",
  "erase",
  "fill",
  "eraseFill",
  "drawLine",
  "drawSphere",
  "drawBox",
  "voxelizeSdf",
  "sweepSpline",
  "decorateSpline",
  "weather",
  "autoLight",
  "repairPhysics",
] as const;

function stripCodeFences(script: string): string {
  const trimmed = script.trim();
  const match = /^```(?:javascript|js|ts|typescript)?\s*\n([\s\S]*?)\n```$/i.exec(trimmed);
  return match ? match[1]!.trim() : trimmed;
}

function stripCommentsForScan(script: string): string {
  return script.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/\/\/[^\n]*/g, " ");
}

function validateScriptStatic(script: string): void {
  if (!script.trim()) {
    throw new Error("Script is empty. Provide JavaScript code calling `voxel.*` methods.");
  }
  const codeOnly = stripCommentsForScan(script);
  for (const { pattern, label } of FORBIDDEN_PATTERNS) {
    if (pattern.test(codeOnly)) {
      throw new Error(`Forbidden construct "${label}" is not allowed in voxel scripts.`);
    }
  }
}

function wrapNamespaceProxy<T extends Record<string, unknown>>(nsLabel: string, obj: T): T {
  const keys = Object.keys(obj);
  return new Proxy(obj, {
    get(target, prop) {
      if (typeof prop === "string" && Object.prototype.hasOwnProperty.call(target, prop)) {
        return target[prop];
      }
      if (typeof prop === "symbol") return undefined;
      throw new Error(
        `"${nsLabel}.${String(prop)}" is not a valid method. Available ${nsLabel} members: ${keys.join(", ")}`,
      );
    },
  });
}

function formatSandboxError(error: unknown, script: string): string {
  const message = error instanceof Error ? error.message : String(error);
  const stack = error instanceof Error ? (error.stack ?? "") : "";
  const locMatch = /voxel-build\.js:(\d+)(?::(\d+))?/.exec(stack);
  if (!locMatch) return message;

  const lineNum = Number(locMatch[1]);
  const colNum = locMatch[2] ? Number(locMatch[2]) : undefined;
  const lines = script.split("\n");
  const codeLine = lineNum >= 1 && lineNum <= lines.length ? lines[lineNum - 1]?.trim() : undefined;
  const locLabel = colNum !== undefined ? `line ${lineNum}:${colNum}` : `line ${lineNum}`;
  if (codeLine) {
    const snippet = codeLine.length > 110 ? `${codeLine.slice(0, 107)}...` : codeLine;
    return `${message} (at ${locLabel}: \`${snippet}\`)`;
  }
  return `${message} (at ${locLabel})`;
}

/**
 * Isolated Node VM sandbox for executing procedural Minecraft voxel DSL scripts.
 * Hydrates from prior persisted scene entries so edits and removals work across turns.
 */
export class VoxelSandbox {
  private readonly config: VoxelSandboxConfig;
  private readonly timeoutMs: number;
  private readonly autoPhysicsRepair: boolean;

  constructor(options: VoxelSandboxOptions = {}) {
    const registry = options.materialRegistry ?? defaultMaterialRegistry;
    this.timeoutMs = options.timeoutMs ?? 10_000;
    this.autoPhysicsRepair = options.autoPhysicsRepair !== false;
    this.config = {
      ...DEFAULT_VOXEL_CONFIG,
      ...options,
      validator: options.validator ?? ((id: string) => registry.isValid(id)),
      suggestMaterial: options.suggestMaterial ?? ((id: string) => registry.suggestSimilar(id)),
    };
  }

  public execute(
    rawScript: string,
    initialEntries: readonly VoxelSceneEntry[] = [],
  ): VoxelExecutionResult {
    const script = stripCodeFences(rawScript);
    validateScriptStatic(script);

    const api = new VoxelAPI(this.config);
    if (initialEntries.length > 0) {
      api.hydrate(initialEntries);
    }

    const sdfProxy = wrapNamespaceProxy("voxel.sdf", api.sdf);
    const curvesProxy = wrapNamespaceProxy("voxel.curves", api.curves);
    const shadeProxy = wrapNamespaceProxy("voxel.shade", api.shade);
    const archProxy = wrapNamespaceProxy("voxel.arch", api.arch);
    const terrainProxy = wrapNamespaceProxy("voxel.terrain", api.terrain);
    const floraProxy = wrapNamespaceProxy("voxel.flora", api.flora);

    const boundMembers: Record<string, unknown> = Object.create(null);
    for (const methodName of PUBLIC_VOXEL_METHODS) {
      const fn = api[methodName];
      if (typeof fn === "function") {
        boundMembers[methodName] = fn.bind(api) as (...args: never[]) => unknown;
      }
    }
    boundMembers.sdf = sdfProxy;
    boundMembers.curves = curvesProxy;
    boundMembers.shade = shadeProxy;
    boundMembers.arch = archProxy;
    boundMembers.terrain = terrainProxy;
    boundMembers.flora = floraProxy;

    const voxelProxy = new Proxy(boundMembers, {
      get(target, prop) {
        if (typeof prop === "string" && Object.prototype.hasOwnProperty.call(target, prop)) {
          return target[prop];
        }
        if (typeof prop === "symbol") return undefined;
        throw new Error(
          `"voxel.${String(prop)}" is not a valid VoxelAPI member. Available namespaces: ${PUBLIC_VOXEL_NAMESPACES.join(", ")}; methods: ${PUBLIC_VOXEL_METHODS.join(", ")}`,
        );
      },
    });

    const logs: string[] = [];
    const pushLog = (prefix: string, args: unknown[]) => {
      if (logs.length >= 100) return;
      const line = args
        .map((arg) => (typeof arg === "string" ? arg : JSON.stringify(arg)))
        .join(" ");
      logs.push(prefix ? `${prefix}: ${line}` : line);
    };

    const sandboxGlobals: Record<string, unknown> = {
      voxel: voxelProxy,
      api: voxelProxy,
      sdf: sdfProxy,
      curves: curvesProxy,
      shade: shadeProxy,
      arch: archProxy,
      terrain: terrainProxy,
      flora: floraProxy,
      console: {
        log: (...args: unknown[]) => pushLog("", args),
        warn: (...args: unknown[]) => pushLog("WARN", args),
        error: (...args: unknown[]) => pushLog("ERROR", args),
      },
      Math,
      Number,
      String,
      Boolean,
      Array,
      Object,
      Map,
      Set,
      JSON,
    };

    for (const alias of TOP_LEVEL_ALIASES) {
      if (boundMembers[alias]) {
        sandboxGlobals[alias] = boundMembers[alias];
      }
    }

    const context = vm.createContext(sandboxGlobals, {
      codeGeneration: { strings: false, wasm: false },
    });

    const startTime = Date.now();
    try {
      vm.runInContext(script, context, {
        timeout: this.timeoutMs,
        displayErrors: true,
        filename: "voxel-build.js",
      });
    } catch (error) {
      throw new Error(`Voxel script execution failed: ${formatSandboxError(error, script)}`);
    }

    const warnings: string[] = [];
    if (this.autoPhysicsRepair) {
      const report = api.repairPhysics();
      const totalRepairs =
        report.gravityFixed +
        report.doorsCompleted +
        report.attachmentsFixed +
        report.detachedRemoved;
      if (totalRepairs > 0) {
        warnings.push(
          `Auto-repaired physics: gravity=${report.gravityFixed}, doors=${report.doorsCompleted}, attachments=${report.attachmentsFixed}, detachedRemoved=${report.detachedRemoved}`,
        );
      }
    }

    const executionMs = Date.now() - startTime;
    const stats = api.getStats();
    const canvas = api.getObservationSpace();

    return {
      rawScript: script,
      voxels: api.getVoxelBuffer(),
      entries: api.exportEntries(),
      bbox: canvas.worldBBox,
      canvas,
      stats: {
        ...stats,
        executionMs,
        warnings,
      },
      logs,
    };
  }
}
