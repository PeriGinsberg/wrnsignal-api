// DEF-057: an Other-only target list states no field. Run: npx tsx this file
import assert from "node:assert/strict"
import { statedTargetFamilies } from "./signals"

assert.deepEqual(statedTargetFamilies(["Other"]), [])
assert.deepEqual(statedTargetFamilies(["Other", "Other"]), [])
assert.deepEqual(statedTargetFamilies(["Sales", "Other"]), ["Sales", "Other"])
assert.deepEqual(statedTargetFamilies(["Marketing"]), ["Marketing"])
assert.deepEqual(statedTargetFamilies([]), [])
assert.deepEqual(statedTargetFamilies(undefined), [])
console.log("statedTargetFamilies: 6 passed")
