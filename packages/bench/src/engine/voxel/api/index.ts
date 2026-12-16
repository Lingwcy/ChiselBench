import type { BlockState, VoxelNode } from "../../shared/voxel.ts";
import { VoxelTransformations } from "./transformations.ts";
import type { Axis3, VoxelSandboxConfig } from "./core.ts";
import { coherentNoise3D, fbm3D, type BoundsInput, type Vec3Input } from "./math3d.ts";
import {
  sdfBox,
  sdfCapsule,
  sdfCone,
  sdfCylinder,
  sdfDisplace,
  sdfEllipsoid,
  sdfFromBounds,
  sdfIntersect,
  sdfMirrorX,
  sdfMirrorZ,
  sdfPlane,
  sdfPolarRepeat,
  sdfRotateAxis,
  sdfRotateY,
  sdfRound,
  sdfRoundBox,
  sdfScale,
  sdfShell,
  sdfSmoothIntersect,
  sdfSmoothSubtract,
  sdfSmoothUnion,
  sdfSphere,
  sdfSubtract,
  sdfTaperedCapsule,
  sdfTorus,
  sdfTranslate,
  sdfTwist,
  sdfUnion,
  voxelizeSdf,
  type SdfMaterialSpec,
  type SdfNode,
  type SdfVoxelizeOptions,
} from "./sdf.ts";
import {
  computeSplineRMF,
  decorateSplineRMF,
  sampleCentripetalCatmullRom,
  sweepSplineRMF,
  type CurveDecoratorContext,
  type CurveMaterialSpec,
  type DecorateSplineOptions,
  type SweepSplineOptions,
} from "./curves.ts";
import {
  PRESET_RAMPS,
  applyVoxelWeathering,
  autoLightInterior,
  createMaterialRamp,
  getBlockTextureSmoothness,
  type AutoLightOptions,
  type MaterialRamp,
  type MaterialRampOptions,
  type RampSpec,
  type VoxelKernelHost,
  type WeatherOptions,
} from "./shading.ts";
import {
  createArchNamespace,
  type ArchNamespace,
  type ArchwayOptions,
  type ChandelierOptions,
  type FacadeBayKind,
  type FacadeFloorSpec,
  type FacadeOptions,
  type FireplaceOptions,
  type HorizontalFacing,
  type PlaceDoorOptions,
  type PlaceWindowOptions,
  type Point2D,
  type Point2Input,
  type RoofOptions,
  type RoofStyle,
  type StaircaseOptions,
  type TurretRoofOptions,
} from "./arch.ts";
import {
  runPhysicsRepairPass,
  type PhysicsRepairOptions,
  type PhysicsRepairReport,
} from "./physics.ts";
import {
  TerrainController,
  createTerrainNamespace,
  type GradeFootprintOptions,
  type GradeSupportStyle,
  type TerrainGenerateOptions,
  type TerrainNamespace,
  type TerrainPreset,
} from "./terrain.ts";
import {
  createFloraNamespace,
  type DrapeVinesOptions,
  type FloraNamespace,
  type GeodesicPathOptions,
  type PoissonItemKind,
  type PoissonScatterItem,
  type PoissonScatterOptions,
  type TreeOptions,
  type TreeSpecies,
} from "./flora.ts";

export type SdfNamespace = {
  readonly sphere: typeof sdfSphere;
  readonly box: typeof sdfBox;
  readonly fromBounds: typeof sdfFromBounds;
  readonly roundBox: typeof sdfRoundBox;
  readonly ellipsoid: typeof sdfEllipsoid;
  readonly capsule: typeof sdfCapsule;
  readonly taperedCapsule: typeof sdfTaperedCapsule;
  readonly cylinder: typeof sdfCylinder;
  readonly cone: typeof sdfCone;
  readonly torus: typeof sdfTorus;
  readonly plane: typeof sdfPlane;
  readonly union: typeof sdfUnion;
  readonly intersect: typeof sdfIntersect;
  readonly subtract: typeof sdfSubtract;
  readonly smoothUnion: typeof sdfSmoothUnion;
  readonly smoothSubtract: typeof sdfSmoothSubtract;
  readonly smoothIntersect: typeof sdfSmoothIntersect;
  readonly shell: typeof sdfShell;
  readonly round: typeof sdfRound;
  readonly translate: typeof sdfTranslate;
  readonly scale: typeof sdfScale;
  readonly rotateY: typeof sdfRotateY;
  readonly rotateAxis: typeof sdfRotateAxis;
  readonly mirrorX: typeof sdfMirrorX;
  readonly mirrorZ: typeof sdfMirrorZ;
  readonly polarRepeat: typeof sdfPolarRepeat;
  readonly twist: typeof sdfTwist;
  readonly displace: typeof sdfDisplace;
  readonly voxelize: (
    node: SdfNode,
    options?: SdfVoxelizeOptions | SdfMaterialSpec,
  ) => { placedCount: number };
};

export type CurvesNamespace = {
  readonly sampleSpline: typeof sampleCentripetalCatmullRom;
  readonly computeRMF: typeof computeSplineRMF;
  readonly sweepSpline: (
    optionsOrPoints: SweepSplineOptions | readonly Vec3Input[],
    maybeRadius?: number | ((t: number) => number),
    maybeMaterialOrOpts?: CurveMaterialSpec | Omit<SweepSplineOptions, "points" | "radius">,
  ) => { placedCount: number };
  readonly decorateSpline: (
    optionsOrPoints: DecorateSplineOptions | readonly Vec3Input[],
    maybeCallbackOrSpacing?: ((ctx: CurveDecoratorContext) => void) | number,
    maybeCallback?: (ctx: CurveDecoratorContext) => void,
  ) => void;
};

export type ShadeNamespace = {
  readonly presets: readonly string[];
  readonly ramp: (
    blocksOrPreset: string | readonly string[],
    options?: MaterialRampOptions,
  ) => MaterialRamp;
  readonly weather: (
    optionsOrRamp?: WeatherOptions | RampSpec,
    maybeOptions?: Omit<WeatherOptions, "ramp">,
  ) => { updatedCount: number };
  readonly autoLight: (
    optionsOrArg?: AutoLightOptions | number | string,
  ) => { lightsPlaced: number; darkSpotsRemaining: number };
  readonly smoothness: typeof getBlockTextureSmoothness;
};

/**
 * VoxelAPI: Unified Minecraft procedural building & neuro-symbolic graphics engine.
 * Hierarchy: VoxelCore -> VoxelPrimitives -> VoxelShapes -> VoxelInteriors -> VoxelTransformations -> VoxelAPI.
 */
export class VoxelAPI extends VoxelTransformations {
  public readonly sdf: SdfNamespace;
  public readonly curves: CurvesNamespace;
  public readonly shade: ShadeNamespace;
  public readonly arch: ArchNamespace;
  public readonly terrain: TerrainNamespace;
  public readonly flora: FloraNamespace;
  private readonly kernelHost: VoxelKernelHost;
  private readonly terrainController: TerrainController;

  constructor(config: Partial<VoxelSandboxConfig> = {}) {
    super(config);

    const host: VoxelKernelHost = {
      maxRange: this.config.maxRange,
      maxVoxels: this.config.maxVoxels,
      getOffset: () => ({ x: this.offset.x, y: this.offset.y, z: this.offset.z }),
      getCurrentElement: () => this.currentElementName,
      setElementName: (name: string) => this.setElementName(name),
      isValidMaterial: (id: string) => {
        const norm = this.normalizeMaterial(id);
        if (!norm) return false;
        return this.config.validator ? this.config.validator(norm) : true;
      },
      validateMaterial: (id: string) => this.validateMaterial(id),
      placeWorld: (
        wx: number,
        wy: number,
        wz: number,
        normalizedType: string,
        state?: BlockState,
        elementName?: string,
      ) => this.placeWorldBlock(wx, wy, wz, normalizedType, state, elementName),
      getWorldVoxel: (wx: number, wy: number, wz: number): VoxelNode | undefined =>
        this.voxels.get(this.getKey(wx, wy, wz)),
      getWorldVoxelElement: (wx: number, wy: number, wz: number): string | undefined =>
        this.voxelKeyToElementName.get(this.getKey(wx, wy, wz)),
      getAllWorldVoxels: () => this.voxels.values(),
      getVoxelCount: () => this.voxels.size,
    };
    this.kernelHost = host;
    this.terrainController = new TerrainController(host);

    this.sdf = Object.freeze({
      sphere: sdfSphere,
      box: sdfBox,
      fromBounds: sdfFromBounds,
      roundBox: sdfRoundBox,
      ellipsoid: sdfEllipsoid,
      capsule: sdfCapsule,
      taperedCapsule: sdfTaperedCapsule,
      cylinder: sdfCylinder,
      cone: sdfCone,
      torus: sdfTorus,
      plane: sdfPlane,
      union: sdfUnion,
      intersect: sdfIntersect,
      subtract: sdfSubtract,
      smoothUnion: sdfSmoothUnion,
      smoothSubtract: sdfSmoothSubtract,
      smoothIntersect: sdfSmoothIntersect,
      shell: sdfShell,
      round: sdfRound,
      translate: sdfTranslate,
      scale: sdfScale,
      rotateY: sdfRotateY,
      rotateAxis: (node: SdfNode, axis: Axis3, angleDeg: number, pivot?: Vec3Input) =>
        sdfRotateAxis(node, axis, angleDeg, pivot),
      mirrorX: sdfMirrorX,
      mirrorZ: sdfMirrorZ,
      polarRepeat: sdfPolarRepeat,
      twist: sdfTwist,
      displace: sdfDisplace,
      voxelize: (node: SdfNode, options?: SdfVoxelizeOptions | SdfMaterialSpec) =>
        voxelizeSdf(host, node, options),
    });

    this.curves = Object.freeze({
      sampleSpline: sampleCentripetalCatmullRom,
      computeRMF: computeSplineRMF,
      sweepSpline: (
        optionsOrPoints: SweepSplineOptions | readonly Vec3Input[],
        maybeRadius?: number | ((t: number) => number),
        maybeMaterialOrOpts?: CurveMaterialSpec | Omit<SweepSplineOptions, "points" | "radius">,
      ) => {
        const res = sweepSplineRMF(host, optionsOrPoints, maybeRadius, maybeMaterialOrOpts);
        return { placedCount: res.placedCount };
      },
      decorateSpline: (
        optionsOrPoints: DecorateSplineOptions | readonly Vec3Input[],
        maybeCallbackOrSpacing?: ((ctx: CurveDecoratorContext) => void) | number,
        maybeCallback?: (ctx: CurveDecoratorContext) => void,
      ) => decorateSplineRMF(host, optionsOrPoints, maybeCallbackOrSpacing, maybeCallback),
    });

    this.shade = Object.freeze({
      presets: Object.freeze(Object.keys(PRESET_RAMPS)),
      ramp: (blocksOrPreset: string | readonly string[], options?: MaterialRampOptions) =>
        createMaterialRamp(host, blocksOrPreset, options),
      weather: (
        optionsOrRamp?: WeatherOptions | RampSpec,
        maybeOptions?: Omit<WeatherOptions, "ramp">,
      ) => applyVoxelWeathering(host, optionsOrRamp, maybeOptions),
      autoLight: (optionsOrArg?: AutoLightOptions | number | string) =>
        autoLightInterior(host, optionsOrArg),
      smoothness: getBlockTextureSmoothness,
    });

    this.arch = createArchNamespace(host);
    this.terrain = createTerrainNamespace(this.terrainController);
    this.flora = createFloraNamespace(host, this.terrainController);
  }

  /** Smooth C2-continuous 3D gradient Perlin noise in [-1, 1]. */
  public coherentNoise(x: number, y: number, z = 0, seed = 1337): number {
    return coherentNoise3D(x, y, z, seed);
  }

  /** Multi-octave 3D fractional Brownian motion (fBm) noise in [-1, 1]. */
  public fbmNoise(
    x: number,
    y: number,
    z = 0,
    octaves = 4,
    lacunarity = 2.02,
    gain = 0.5,
    seed = 1337,
  ): number {
    return fbm3D(x, y, z, octaves, lacunarity, gain, seed);
  }

  /** Convenience flat method alias for `voxel.sdf.voxelize(node, options)`. */
  public voxelizeSdf(
    node: SdfNode,
    options?: SdfVoxelizeOptions | SdfMaterialSpec,
  ): { placedCount: number } {
    return voxelizeSdf(this.kernelHost, node, options);
  }

  /** Convenience flat method alias for `voxel.curves.sweepSpline(...)`. */
  public sweepSpline(
    optionsOrPoints: SweepSplineOptions | readonly Vec3Input[],
    maybeRadius?: number | ((t: number) => number),
    maybeMaterialOrOpts?: CurveMaterialSpec | Omit<SweepSplineOptions, "points" | "radius">,
  ): { placedCount: number } {
    const res = sweepSplineRMF(
      this.kernelHost,
      optionsOrPoints,
      maybeRadius,
      maybeMaterialOrOpts,
    );
    return { placedCount: res.placedCount };
  }

  /** Convenience flat method alias for `voxel.curves.decorateSpline(...)`. */
  public decorateSpline(
    optionsOrPoints: DecorateSplineOptions | readonly Vec3Input[],
    maybeCallbackOrSpacing?: ((ctx: CurveDecoratorContext) => void) | number,
    maybeCallback?: (ctx: CurveDecoratorContext) => void,
  ): void {
    decorateSplineRMF(this.kernelHost, optionsOrPoints, maybeCallbackOrSpacing, maybeCallback);
  }

  /** Convenience flat method alias for `voxel.shade.weather(...)`. */
  public weather(
    optionsOrRamp?: WeatherOptions | RampSpec,
    maybeOptions?: Omit<WeatherOptions, "ramp">,
  ): { updatedCount: number } {
    return applyVoxelWeathering(this.kernelHost, optionsOrRamp, maybeOptions);
  }

  /** Convenience flat method alias for `voxel.shade.autoLight(...)`. */
  public autoLight(
    optionsOrArg?: AutoLightOptions | number | string,
  ): { lightsPlaced: number; darkSpotsRemaining: number } {
    return autoLightInterior(this.kernelHost, optionsOrArg);
  }

  /** Run compile-time Minecraft physics & block-state integrity pass (`voxel.arch.repairPhysics`). */
  public repairPhysics(options?: PhysicsRepairOptions): PhysicsRepairReport {
    return runPhysicsRepairPass(this.kernelHost, options);
  }
}

export { DEFAULT_VOXEL_CONFIG } from "./core.ts";
export type { Axis3, Plane3, Point3, PointInput, RepeatCallback, VoxelSandboxConfig } from "./core.ts";
export type { BoundsInput, Vec3, Vec3Input, SubBlockFamily } from "./math3d.ts";
export type { SdfNode, SdfShadeContext, SdfVoxelizeOptions, SdfMaterialSpec } from "./sdf.ts";
export type {
  RMFStation,
  SweepProfilePreset,
  SweepProfileSpec,
  CurveShadeContext,
  CurveMaterialSpec,
  SweepSplineOptions,
  CurveDecoratorContext,
  DecorateSplineOptions,
} from "./curves.ts";
export type {
  MaterialRamp,
  MaterialRampOptions,
  RampSpec,
  WeatherOptions,
  AutoLightOptions,
} from "./shading.ts";
export type {
  ArchNamespace,
  HorizontalFacing,
  Point2D,
  Point2Input,
  RoofStyle,
  RoofOptions,
  TurretRoofOptions,
  FacadeBayKind,
  FacadeFloorSpec,
  FacadeOptions,
  PlaceWindowOptions,
  PlaceDoorOptions,
  StaircaseOptions,
  ArchwayOptions,
  FireplaceOptions,
  ChandelierOptions,
} from "./arch.ts";
export type { PhysicsRepairOptions, PhysicsRepairReport } from "./physics.ts";
export type {
  TerrainNamespace,
  TerrainPreset,
  TerrainGenerateOptions,
  GradeSupportStyle,
  GradeFootprintOptions,
} from "./terrain.ts";
export type {
  FloraNamespace,
  TreeSpecies,
  TreeOptions,
  PoissonItemKind,
  PoissonScatterItem,
  PoissonScatterOptions,
  DrapeVinesOptions,
  GeodesicPathOptions,
} from "./flora.ts";
