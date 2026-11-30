// Builds the runtime models in public/models from the pristine sources in assets/.
//
//   npm run optimize:models
//
// The village kit keeps its node names and transforms (navigation and landmarks read them), so it is
// only deduplicated, pruned of unused data and meshopt-compressed. Characters get the same treatment.
import { mkdir, readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { NodeIO } from "@gltf-transform/core";
import { EXTMeshoptCompression, KHRMaterialsEmissiveStrength } from "@gltf-transform/extensions";
import { dedup, prune } from "@gltf-transform/functions";
import { MeshoptEncoder, MeshoptDecoder } from "meshoptimizer";

const root = fileURLToPath(new URL("..", import.meta.url));
const source = join(root, "assets");
const target = join(root, "public", "models");

await MeshoptEncoder.ready;
await MeshoptDecoder.ready;
const io = new NodeIO()
  .registerExtensions([EXTMeshoptCompression, KHRMaterialsEmissiveStrength])
  .registerDependencies({ "meshopt.encoder": MeshoptEncoder, "meshopt.decoder": MeshoptDecoder });

await mkdir(target, { recursive: true });
const files = (await readdir(source)).filter((name) => name.endsWith(".glb"));
let before = 0;
let after = 0;
for (const name of files) {
  const document = await io.read(join(source, name));
  await document.transform(
    dedup(),
    prune({ keepLeaves: true, keepAttributes: true }),
  );
  document.createExtension(EXTMeshoptCompression).setRequired(true).setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.FILTER });
  await io.write(join(target, name), document);
  const [original, optimized] = await Promise.all([stat(join(source, name)), stat(join(target, name))]);
  before += original.size;
  after += optimized.size;
  console.log(`${name.padEnd(38)} ${(original.size / 1048576).toFixed(2)} MB -> ${(optimized.size / 1048576).toFixed(2)} MB`);
}
console.log(`total ${(before / 1048576).toFixed(1)} MB -> ${(after / 1048576).toFixed(1)} MB (${Math.round((1 - after / before) * 100)}% smaller)`);
