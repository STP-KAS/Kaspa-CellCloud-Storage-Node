import fs from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';

const FIXED_GUID = Buffer.from('11111111111111111111111111111111', 'hex');

function rvaOffset(buffer, pe, sections, rva) {
  for (const section of sections) {
    const size = Math.max(section.virtualSize, section.rawSize);
    if (rva >= section.virtualAddress && rva < section.virtualAddress + size) return section.pointerToRawData + (rva - section.virtualAddress);
  }
  throw Error('PE_RVA_NOT_MAPPED');
}

export function normalizePe(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 0x40 || buffer[0] !== 0x4d || buffer[1] !== 0x5a) throw Error('INVALID_PE');
  const pe = buffer.readUInt32LE(0x3c);
  if (buffer.toString('ascii', pe, pe + 4) !== 'PE\0\0') throw Error('INVALID_PE');
  const coff = pe + 4, optional = coff + 20, magic = buffer.readUInt16LE(optional);
  if (![0x10b, 0x20b].includes(magic)) throw Error('INVALID_PE_OPTIONAL');
  const sectionCount = buffer.readUInt16LE(coff + 2), optionalSize = buffer.readUInt16LE(coff + 16);
  const sections = [];
  for (let index = 0; index < sectionCount; index++) {
    const offset = optional + optionalSize + index * 40;
    sections.push({
      virtualSize: buffer.readUInt32LE(offset + 8),
      virtualAddress: buffer.readUInt32LE(offset + 12),
      rawSize: buffer.readUInt32LE(offset + 16),
      pointerToRawData: buffer.readUInt32LE(offset + 20),
    });
  }
  const directories = optional + (magic === 0x20b ? 112 : 96);
  const cliRva = buffer.readUInt32LE(directories + 14 * 8);
  if (!cliRva) throw Error('PE_CLI_HEADER_REQUIRED');
  const cli = rvaOffset(buffer, pe, sections, cliRva);
  const metadataRva = buffer.readUInt32LE(cli + 8);
  const metadata = rvaOffset(buffer, pe, sections, metadataRva);
  if (buffer.readUInt32LE(metadata) !== 0x424a5342) throw Error('INVALID_CLI_METADATA');
  const versionLength = buffer.readUInt32LE(metadata + 12);
  let cursor = metadata + 16 + versionLength;
  cursor += (4 - (cursor % 4)) % 4;
  const streams = buffer.readUInt16LE(cursor + 2);
  cursor += 4;
  let guid = null;
  for (let index = 0; index < streams; index++) {
    const offset = buffer.readUInt32LE(cursor), size = buffer.readUInt32LE(cursor + 4);
    const nameStart = cursor + 8;
    let end = nameStart;
    while (end < buffer.length && buffer[end] !== 0) end++;
    const name = buffer.toString('ascii', nameStart, end);
    if (name === '#GUID') guid = {offset: metadata + offset, size};
    cursor = nameStart + Math.ceil((end - nameStart + 1) / 4) * 4;
  }
  if (!guid || guid.size < 16) throw Error('PE_GUID_HEAP_REQUIRED');
  buffer.writeUInt32LE(0, pe + 8);
  FIXED_GUID.copy(buffer, guid.offset);
  return buffer;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const file = process.argv[2];
  if (!file) throw Error('Usage: node windows/normalize-pe.mjs FILE');
  const target = path.resolve(file);
  const before = await fs.readFile(target);
  const after = normalizePe(Buffer.from(before));
  await fs.writeFile(target, after);
  console.log(JSON.stringify({event: 'pe-normalized', file: target, bytes: after.length}));
}
