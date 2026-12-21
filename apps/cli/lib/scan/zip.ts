export interface ZipEntry {
  name: string;
  data: Uint8Array;
}

export interface ZipReadOptions {
  maxEntryBytes?: number;
}

export class ZipError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ZipError";
  }
}

const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_SIGNATURE = 0x02014b50;
const LOCAL_SIGNATURE = 0x04034b50;
const EOCD_MIN_SIZE = 22;
const MAX_COMMENT_SIZE = 0xffff;

function u16(data: Uint8Array, offset: number): number {
  return data[offset]! | (data[offset + 1]! << 8);
}

function u32(data: Uint8Array, offset: number): number {
  return (
    (data[offset]! |
      (data[offset + 1]! << 8) |
      (data[offset + 2]! << 16) |
      (data[offset + 3]! << 24)) >>>
    0
  );
}

function findEndOfCentralDirectory(data: Uint8Array): number {
  if (data.length < EOCD_MIN_SIZE) throw new ZipError("Not a ZIP archive");
  const minimum = Math.max(0, data.length - EOCD_MIN_SIZE - MAX_COMMENT_SIZE);
  for (let offset = data.length - EOCD_MIN_SIZE; offset >= minimum; offset--) {
    if (u32(data, offset) !== EOCD_SIGNATURE) continue;
    const commentLength = u16(data, offset + 20);
    if (offset + EOCD_MIN_SIZE + commentLength === data.length) return offset;
  }
  for (let offset = data.length - EOCD_MIN_SIZE; offset >= minimum; offset--) {
    if (u32(data, offset) === EOCD_SIGNATURE) return offset;
  }
  throw new ZipError("Not a ZIP archive");
}

async function inflateRaw(compressed: Uint8Array): Promise<Uint8Array> {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(compressed);
      controller.close();
    },
  }).pipeThrough(new DecompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export async function readZipEntries(
  data: Uint8Array,
  options: ZipReadOptions = {},
): Promise<ZipEntry[]> {
  const eocd = findEndOfCentralDirectory(data);
  const entryCount = u16(data, eocd + 10);
  const centralDirectoryOffset = u32(data, eocd + 16);

  if (entryCount === 0xffff || centralDirectoryOffset === 0xffffffff) {
    throw new ZipError("ZIP64 archives are not supported");
  }

  const decoder = new TextDecoder("utf-8");
  const entries: ZipEntry[] = [];
  let position = centralDirectoryOffset;

  for (let index = 0; index < entryCount; index++) {
    if (position + 46 > data.length || u32(data, position) !== CENTRAL_SIGNATURE) {
      throw new ZipError("Invalid ZIP central directory");
    }

    const method = u16(data, position + 10);
    const compressedSize = u32(data, position + 20);
    const uncompressedSize = u32(data, position + 24);
    const nameLength = u16(data, position + 28);
    const extraLength = u16(data, position + 30);
    const commentLength = u16(data, position + 32);
    const localHeaderOffset = u32(data, position + 42);
    const nameEnd = position + 46 + nameLength;
    if (nameEnd > data.length) throw new ZipError("Invalid ZIP entry name");
    const name = decoder.decode(data.subarray(position + 46, nameEnd));
    position = nameEnd + extraLength + commentLength;

    if (name.endsWith("/")) continue;
    if (options.maxEntryBytes !== undefined && uncompressedSize > options.maxEntryBytes) {
      throw new ZipError(`ZIP entry ${name} exceeds the size limit`);
    }
    if (localHeaderOffset + 30 > data.length || u32(data, localHeaderOffset) !== LOCAL_SIGNATURE) {
      throw new ZipError(`Invalid ZIP local header for ${name}`);
    }

    const localNameLength = u16(data, localHeaderOffset + 26);
    const localExtraLength = u16(data, localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLength + localExtraLength;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > data.length) throw new ZipError(`Truncated ZIP entry ${name}`);
    const compressed = data.subarray(dataStart, dataEnd);

    let bytes: Uint8Array;
    if (method === 0) {
      bytes = compressed;
    } else if (method === 8) {
      bytes = await inflateRaw(compressed);
    } else {
      throw new ZipError(`Unsupported ZIP compression method ${method} for ${name}`);
    }

    entries.push({ name, data: bytes });
  }

  return entries;
}

export function isZip(data: Uint8Array): boolean {
  return (
    data.length >= 4 &&
    data[0] === 0x50 &&
    data[1] === 0x4b &&
    (data[2] === 0x03 || data[2] === 0x05 || data[2] === 0x07)
  );
}

export function isBinaryData(data: Uint8Array): boolean {
  const limit = Math.min(data.length, 8000);
  for (let i = 0; i < limit; i++) {
    if (data[i] === 0) return true;
  }
  return false;
}
