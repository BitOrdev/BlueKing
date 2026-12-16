import {
  keccak256,
  encodeAbiParameters,
  padHex,
  stringToHex,
  toHex,
} from "viem";

function domainHash(address, chainId) {
  return keccak256(
    encodeAbiParameters(
      [
        { type: "bytes32" },
        { type: "bytes32" },
        { type: "bytes32" },
        { type: "uint256" },
        { type: "address" },
      ],
      [
        keccak256(
          stringToHex(
            "EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)",
          ),
        ),
        keccak256(stringToHex("BlueKing")),
        keccak256(stringToHex("1")),
        BigInt(chainId),
        address,
      ],
    ),
  );
}
function shortString(value) {
  const hex = stringToHex(value).slice(2);
  return (
    "0x" + hex.padEnd(62, "0") + (hex.length / 2).toString(16).padStart(2, "0")
  );
}
export function expectedRuntime(
  reference,
  { escrow, token, oracle, chainId = 8453 },
) {
  const words = {
    TOKEN: padHex(token, { size: 32 }),
    ORACLE: padHex(oracle, { size: 32 }),
    CHAIN_ID: toHex(BigInt(chainId), { size: 32 }),
    _cachedDomainSeparator: domainHash(escrow, chainId),
    _cachedChainId: toHex(BigInt(chainId), { size: 32 }),
    _cachedThis: padHex(escrow, { size: 32 }),
    _hashedName: keccak256(stringToHex("BlueKing")),
    _hashedVersion: keccak256(stringToHex("1")),
    _name: shortString("BlueKing"),
    _version: shortString("1"),
  };
  let code = reference.bytecode.slice(2);
  for (const [name, positions] of Object.entries(reference.refs)) {
    const word = words[name];
    if (!word) throw Error("Unknown immutable " + name);
    for (const { start, length } of positions) {
      if (length !== 32 || start < 0 || start * 2 + 64 > code.length)
        throw Error("Invalid immutable positions");
      code =
        code.slice(0, start * 2) +
        word.slice(2).toLowerCase() +
        code.slice(start * 2 + 64);
    }
  }
  return "0x" + code;
}
// The known Solidity 0.8.30 compiler appends a CBOR map and its two-byte
// size. Modern generated runtime can contain a data section between INVALID
// and the CBOR map (e.g. OZ 5.5.0's storage slot). Compare ALL bytes before
// the metadata, including that data. Only recognize canonical 0.8.30 CBOR
// metadata formats; do not locate the boundary by scanning for an opcode.
export function executablePart(code) {
  if (typeof code !== "string" || !/^0x(?:[0-9a-fA-F]{2})+$/.test(code))
    throw Error("Invalid bytecode");
  const hex = code.slice(2).toLowerCase(), len = parseInt(hex.slice(-4), 16) * 2,
    offset = hex.length - 4 - len;
  if (len < 4 || len > 1024 || offset < 2)
    throw Error("Unexpected metadata trailer");
  const metadata = hex.slice(offset, -4);
  const ipfs = /^a2646970667358221220[0-9a-f]{64}64736f6c634300081e$/;
  const swarm = /^a265627a7a72315820[0-9a-f]{64}64736f6c634300081e$/;
  const versionOnly = /^a164736f6c634300081e$/;
  if (![ipfs, swarm, versionOnly].some(pattern => pattern.test(metadata)))
    throw Error("Unexpected metadata trailer");
  return hex.slice(0, offset);
}
export function verifyRuntimeCode(code, references, parameters) {
  if (typeof code !== "string" || !/^0x(?:[0-9a-fA-F]{2})+$/.test(code))
    throw Error("Invalid bytecode");
  const fullCode = code.toLowerCase();
  // A compiler configured with appendCBOR=false has no trailer to parse.
  // Only accept that format on an exact full-byte match against a separate
  // trusted, locally compiled no-CBOR runtime with the real immutables.
  for (const ref of references) {
    if (ref.metadataMode === "none" &&
        fullCode === expectedRuntime(ref, parameters).toLowerCase())
      return { codeHash: keccak256(code), profile: ref.profile };
  }

  let actual;
  try {
    actual = executablePart(code);
  } catch (error) {
    if (error.message !== "Unexpected metadata trailer") throw error;
    throw Error("Runtime has an unsupported metadata trailer or does not exactly match a compiled no-CBOR reference.");
  }
  for (const ref of references) {
    if (ref.metadataMode === "none") continue;
    if (actual === executablePart(expectedRuntime(ref, parameters)))
      return { codeHash: keccak256(code), profile: ref.profile };
  }
  throw Error(
    "Deployed executable differs from the compiled BlueKing source. No transfer may be requested.",
  );
}
