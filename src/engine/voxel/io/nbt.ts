import { gunzipSync, gzipSync } from "node:zlib";

export const NBT_TAG_END = 0;
export const NBT_TAG_BYTE = 1;
export const NBT_TAG_SHORT = 2;
export const NBT_TAG_INT = 3;
export const NBT_TAG_LONG = 4;
export const NBT_TAG_FLOAT = 5;
export const NBT_TAG_DOUBLE = 6;
export const NBT_TAG_BYTE_ARRAY = 7;
export const NBT_TAG_STRING = 8;
export const NBT_TAG_LIST = 9;
export const NBT_TAG_COMPOUND = 10;
export const NBT_TAG_INT_ARRAY = 11;
export const NBT_TAG_LONG_ARRAY = 12;

export type NbtTagType =
  | typeof NBT_TAG_BYTE
  | typeof NBT_TAG_SHORT
  | typeof NBT_TAG_INT
  | typeof NBT_TAG_LONG
  | typeof NBT_TAG_FLOAT
  | typeof NBT_TAG_DOUBLE
  | typeof NBT_TAG_BYTE_ARRAY
  | typeof NBT_TAG_STRING
  | typeof NBT_TAG_LIST
  | typeof NBT_TAG_COMPOUND
  | typeof NBT_TAG_INT_ARRAY
  | typeof NBT_TAG_LONG_ARRAY;

export type NbtTag =
  | { readonly type: typeof NBT_TAG_BYTE; readonly value: number }
  | { readonly type: typeof NBT_TAG_SHORT; readonly value: number }
  | { readonly type: typeof NBT_TAG_INT; readonly value: number }
  | { readonly type: typeof NBT_TAG_LONG; readonly value: bigint }
  | { readonly type: typeof NBT_TAG_FLOAT; readonly value: number }
  | { readonly type: typeof NBT_TAG_DOUBLE; readonly value: number }
  | { readonly type: typeof NBT_TAG_BYTE_ARRAY; readonly value: Uint8Array }
  | { readonly type: typeof NBT_TAG_STRING; readonly value: string }
  | {
      readonly type: typeof NBT_TAG_LIST;
      readonly elementType: NbtTagType | typeof NBT_TAG_END;
      readonly items: ReadonlyArray<NbtTag>;
    }
  | { readonly type: typeof NBT_TAG_COMPOUND; readonly value: Readonly<Record<string, NbtTag>> }
  | { readonly type: typeof NBT_TAG_INT_ARRAY; readonly value: Int32Array }
  | { readonly type: typeof NBT_TAG_LONG_ARRAY; readonly value: BigInt64Array };

export type NbtCompoundTag = Extract<NbtTag, { readonly type: typeof NBT_TAG_COMPOUND }>;

export type NbtRoot = {
  readonly name: string;
  readonly root: NbtCompoundTag;
};

export const nbt = {
  byte: (value: number): NbtTag => ({ type: NBT_TAG_BYTE, value: (value << 24) >> 24 }),
  short: (value: number): NbtTag => ({ type: NBT_TAG_SHORT, value: (value << 16) >> 16 }),
  int: (value: number): NbtTag => ({ type: NBT_TAG_INT, value: value | 0 }),
  long: (value: bigint): NbtTag => ({ type: NBT_TAG_LONG, value }),
  float: (value: number): NbtTag => ({ type: NBT_TAG_FLOAT, value }),
  double: (value: number): NbtTag => ({ type: NBT_TAG_DOUBLE, value }),
  byteArray: (value: Uint8Array): NbtTag => ({ type: NBT_TAG_BYTE_ARRAY, value }),
  string: (value: string): NbtTag => ({ type: NBT_TAG_STRING, value }),
  list: (
    elementType: NbtTagType | typeof NBT_TAG_END,
    items: ReadonlyArray<NbtTag>,
  ): NbtTag => ({
    type: NBT_TAG_LIST,
    elementType: items.length === 0 ? NBT_TAG_END : elementType,
    items,
  }),
  compound: (value: Readonly<Record<string, NbtTag>>): NbtCompoundTag => ({
    type: NBT_TAG_COMPOUND,
    value,
  }),
  intArray: (value: Int32Array | ReadonlyArray<number>): NbtTag => ({
    type: NBT_TAG_INT_ARRAY,
    value: value instanceof Int32Array ? value : Int32Array.from(value),
  }),
  longArray: (value: BigInt64Array | ReadonlyArray<bigint>): NbtTag => ({
    type: NBT_TAG_LONG_ARRAY,
    value: value instanceof BigInt64Array ? value : BigInt64Array.from(value),
  }),
} as const;

const utf8Encoder = new TextEncoder();
const utf8Decoder = new TextDecoder("utf-8");

class BinaryWriter {
  private buf = new Uint8Array(4096);
  private view = new DataView(this.buf.buffer);
  private pos = 0;

  private ensure(extra: number): void {
    const needed = this.pos + extra;
    if (needed <= this.buf.length) return;
    let nextLen = this.buf.length * 2;
    while (nextLen < needed) nextLen *= 2;
    const next = new Uint8Array(nextLen);
    next.set(this.buf.subarray(0, this.pos));
    this.buf = next;
    this.view = new DataView(this.buf.buffer);
  }

  public writeU8(v: number): void {
    this.ensure(1);
    this.buf[this.pos++] = v & 0xff;
  }

  public writeI8(v: number): void {
    this.ensure(1);
    this.view.setInt8(this.pos, v);
    this.pos += 1;
  }

  public writeI16(v: number): void {
    this.ensure(2);
    this.view.setInt16(this.pos, v, false);
    this.pos += 2;
  }

  public writeU16(v: number): void {
    this.ensure(2);
    this.view.setUint16(this.pos, v, false);
    this.pos += 2;
  }

  public writeI32(v: number): void {
    this.ensure(4);
    this.view.setInt32(this.pos, v, false);
    this.pos += 4;
  }

  public writeI64(v: bigint): void {
    this.ensure(8);
    this.view.setBigInt64(this.pos, v, false);
    this.pos += 8;
  }

  public writeF32(v: number): void {
    this.ensure(4);
    this.view.setFloat32(this.pos, v, false);
    this.pos += 4;
  }

  public writeF64(v: number): void {
    this.ensure(8);
    this.view.setFloat64(this.pos, v, false);
    this.pos += 8;
  }

  public writeBytes(bytes: Uint8Array): void {
    this.ensure(bytes.length);
    this.buf.set(bytes, this.pos);
    this.pos += bytes.length;
  }

  public writeString(str: string): void {
    const encoded = utf8Encoder.encode(str);
    if (encoded.length > 65535) {
      throw new Error(`NBT string exceeds 65535 UTF-8 bytes (${encoded.length}).`);
    }
    this.writeU16(encoded.length);
    this.writeBytes(encoded);
  }

  public finish(): Uint8Array {
    return this.buf.slice(0, this.pos);
  }
}

class BinaryReader {
  private readonly buf: Uint8Array;
  private readonly view: DataView;
  private pos = 0;

  constructor(bytes: Uint8Array) {
    this.buf = bytes;
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  private check(n: number): void {
    if (this.pos + n > this.buf.length) {
      throw new Error(
        `Unexpected EOF while decoding NBT at byte ${this.pos} (needed ${n}, total ${this.buf.length}).`,
      );
    }
  }

  public readU8(): number {
    this.check(1);
    return this.buf[this.pos++]!;
  }

  public readI8(): number {
    this.check(1);
    const v = this.view.getInt8(this.pos);
    this.pos += 1;
    return v;
  }

  public readI16(): number {
    this.check(2);
    const v = this.view.getInt16(this.pos, false);
    this.pos += 2;
    return v;
  }

  public readU16(): number {
    this.check(2);
    const v = this.view.getUint16(this.pos, false);
    this.pos += 2;
    return v;
  }

  public readI32(): number {
    this.check(4);
    const v = this.view.getInt32(this.pos, false);
    this.pos += 4;
    return v;
  }

  public readI64(): bigint {
    this.check(8);
    const v = this.view.getBigInt64(this.pos, false);
    this.pos += 8;
    return v;
  }

  public readF32(): number {
    this.check(4);
    const v = this.view.getFloat32(this.pos, false);
    this.pos += 4;
    return v;
  }

  public readF64(): number {
    this.check(8);
    const v = this.view.getFloat64(this.pos, false);
    this.pos += 8;
    return v;
  }

  public readBytes(len: number): Uint8Array {
    if (len < 0) throw new Error(`Negative NBT byte array length (${len}).`);
    this.check(len);
    const out = this.buf.slice(this.pos, this.pos + len);
    this.pos += len;
    return out;
  }

  public readString(): string {
    const len = this.readU16();
    this.check(len);
    const slice = this.buf.subarray(this.pos, this.pos + len);
    this.pos += len;
    return utf8Decoder.decode(slice);
  }
}

function writePayload(w: BinaryWriter, tag: NbtTag): void {
  switch (tag.type) {
    case NBT_TAG_BYTE:
      w.writeI8(tag.value);
      break;
    case NBT_TAG_SHORT:
      w.writeI16(tag.value);
      break;
    case NBT_TAG_INT:
      w.writeI32(tag.value);
      break;
    case NBT_TAG_LONG:
      w.writeI64(tag.value);
      break;
    case NBT_TAG_FLOAT:
      w.writeF32(tag.value);
      break;
    case NBT_TAG_DOUBLE:
      w.writeF64(tag.value);
      break;
    case NBT_TAG_BYTE_ARRAY:
      w.writeI32(tag.value.length);
      w.writeBytes(tag.value);
      break;
    case NBT_TAG_STRING:
      w.writeString(tag.value);
      break;
    case NBT_TAG_LIST: {
      const elemType = tag.items.length === 0 ? NBT_TAG_END : tag.elementType;
      w.writeU8(elemType);
      w.writeI32(tag.items.length);
      for (const item of tag.items) {
        writePayload(w, item);
      }
      break;
    }
    case NBT_TAG_COMPOUND:
      for (const [k, child] of Object.entries(tag.value)) {
        w.writeU8(child.type);
        w.writeString(k);
        writePayload(w, child);
      }
      w.writeU8(NBT_TAG_END);
      break;
    case NBT_TAG_INT_ARRAY:
      w.writeI32(tag.value.length);
      for (let i = 0; i < tag.value.length; i++) {
        w.writeI32(tag.value[i]!);
      }
      break;
    case NBT_TAG_LONG_ARRAY:
      w.writeI32(tag.value.length);
      for (let i = 0; i < tag.value.length; i++) {
        w.writeI64(tag.value[i]!);
      }
      break;
  }
}

function readPayload(r: BinaryReader, tagType: number, depth = 0): NbtTag {
  if (depth > 256) {
    throw new Error("NBT nesting depth exceeded 256.");
  }
  switch (tagType) {
    case NBT_TAG_BYTE:
      return { type: NBT_TAG_BYTE, value: r.readI8() };
    case NBT_TAG_SHORT:
      return { type: NBT_TAG_SHORT, value: r.readI16() };
    case NBT_TAG_INT:
      return { type: NBT_TAG_INT, value: r.readI32() };
    case NBT_TAG_LONG:
      return { type: NBT_TAG_LONG, value: r.readI64() };
    case NBT_TAG_FLOAT:
      return { type: NBT_TAG_FLOAT, value: r.readF32() };
    case NBT_TAG_DOUBLE:
      return { type: NBT_TAG_DOUBLE, value: r.readF64() };
    case NBT_TAG_BYTE_ARRAY: {
      const len = r.readI32();
      return { type: NBT_TAG_BYTE_ARRAY, value: r.readBytes(len) };
    }
    case NBT_TAG_STRING:
      return { type: NBT_TAG_STRING, value: r.readString() };
    case NBT_TAG_LIST: {
      const elemType = r.readU8() as NbtTagType | typeof NBT_TAG_END;
      const len = r.readI32();
      if (len <= 0 || elemType === NBT_TAG_END) {
        return { type: NBT_TAG_LIST, elementType: NBT_TAG_END, items: [] };
      }
      const items: NbtTag[] = new Array(len);
      for (let i = 0; i < len; i++) {
        items[i] = readPayload(r, elemType, depth + 1);
      }
      return { type: NBT_TAG_LIST, elementType: elemType, items };
    }
    case NBT_TAG_COMPOUND: {
      const map: Record<string, NbtTag> = {};
      while (true) {
        const childType = r.readU8();
        if (childType === NBT_TAG_END) break;
        const key = r.readString();
        map[key] = readPayload(r, childType, depth + 1);
      }
      return { type: NBT_TAG_COMPOUND, value: map };
    }
    case NBT_TAG_INT_ARRAY: {
      const len = r.readI32();
      if (len < 0) throw new Error(`Invalid NBT IntArray length (${len}).`);
      const arr = new Int32Array(len);
      for (let i = 0; i < len; i++) {
        arr[i] = r.readI32();
      }
      return { type: NBT_TAG_INT_ARRAY, value: arr };
    }
    case NBT_TAG_LONG_ARRAY: {
      const len = r.readI32();
      if (len < 0) throw new Error(`Invalid NBT LongArray length (${len}).`);
      const arr = new BigInt64Array(len);
      for (let i = 0; i < len; i++) {
        arr[i] = r.readI64();
      }
      return { type: NBT_TAG_LONG_ARRAY, value: arr };
    }
    default:
      throw new Error(`Unsupported NBT tag ID: ${tagType}.`);
  }
}

export function encodeNbt(doc: NbtRoot, compress = true): Uint8Array {
  const writer = new BinaryWriter();
  writer.writeU8(NBT_TAG_COMPOUND);
  writer.writeString(doc.name);
  writePayload(writer, doc.root);
  const raw = writer.finish();
  return compress ? new Uint8Array(gzipSync(raw)) : raw;
}

export function decodeNbt(input: Uint8Array): NbtRoot {
  const isGzip = input.length >= 2 && input[0] === 0x1f && input[1] === 0x8b;
  const raw = isGzip ? new Uint8Array(gunzipSync(input)) : input;
  const reader = new BinaryReader(raw);
  const rootType = reader.readU8();
  if (rootType !== NBT_TAG_COMPOUND) {
    throw new Error(`Expected root NBT_TAG_COMPOUND (10), received tag ${rootType}.`);
  }
  const name = reader.readString();
  const root = readPayload(reader, NBT_TAG_COMPOUND, 0) as NbtCompoundTag;
  return { name, root };
}

// ---------------- Typed Compound Lookup Helpers ----------------

export function getCompound(
  parent: Readonly<Record<string, NbtTag>>,
  key: string,
): Readonly<Record<string, NbtTag>> | undefined {
  const tag = parent[key];
  return tag?.type === NBT_TAG_COMPOUND ? tag.value : undefined;
}

export function getNumber(
  parent: Readonly<Record<string, NbtTag>>,
  key: string,
): number | undefined {
  const tag = parent[key];
  if (!tag) return undefined;
  if (
    tag.type === NBT_TAG_BYTE ||
    tag.type === NBT_TAG_SHORT ||
    tag.type === NBT_TAG_INT ||
    tag.type === NBT_TAG_FLOAT ||
    tag.type === NBT_TAG_DOUBLE
  ) {
    return tag.value;
  }
  if (tag.type === NBT_TAG_LONG) {
    return Number(tag.value);
  }
  return undefined;
}

export function getString(
  parent: Readonly<Record<string, NbtTag>>,
  key: string,
): string | undefined {
  const tag = parent[key];
  return tag?.type === NBT_TAG_STRING ? tag.value : undefined;
}

export function getByteArray(
  parent: Readonly<Record<string, NbtTag>>,
  key: string,
): Uint8Array | undefined {
  const tag = parent[key];
  return tag?.type === NBT_TAG_BYTE_ARRAY ? tag.value : undefined;
}

export function getIntArray(
  parent: Readonly<Record<string, NbtTag>>,
  key: string,
): Int32Array | undefined {
  const tag = parent[key];
  return tag?.type === NBT_TAG_INT_ARRAY ? tag.value : undefined;
}

export function getLongArray(
  parent: Readonly<Record<string, NbtTag>>,
  key: string,
): BigInt64Array | undefined {
  const tag = parent[key];
  return tag?.type === NBT_TAG_LONG_ARRAY ? tag.value : undefined;
}

export function getList(
  parent: Readonly<Record<string, NbtTag>>,
  key: string,
): ReadonlyArray<NbtTag> | undefined {
  const tag = parent[key];
  return tag?.type === NBT_TAG_LIST ? tag.items : undefined;
}
