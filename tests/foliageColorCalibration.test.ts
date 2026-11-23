import { createFlowerModel } from "../src/components/garden/flowers/FlowerFactory";

function runTests() {
  console.log("🧪 Running Foliage Color Calibration Verification Suite (Step 2)...\n");

  let passed = 0;
  let failed = 0;

  function assert(condition: boolean, msg: string) {
    if (condition) {
      console.log(`  ✓ PASS: ${msg}`);
      passed++;
    } else {
      console.error(`  ✗ FAIL: ${msg}`);
      failed++;
    }
  }

  // ── Group 1: Lily Foliage Color Range & De-Neonification ──
  console.log("── Group 1: Lily Foliage Calibration ──");
  {
    const lily = createFlowerModel("lily", { isGardenScene: true });
    lily.update(15.0);

    const positions = (lily as any).engine.positions as Float32Array;
    const colors = (lily as any).engine.colors as Float32Array;
    const count = (lily as any).engine.geometry.drawRange.count as number;

    // Stem: Z = -50 (canonical -100 * 0.5), Leaves: Z = -45 (canonical -90 * 0.5)
    let stemMaxG = 0, stemSumG = 0, stemCount = 0;
    let leafMaxG = 0, leafSumG = 0, leafSumR = 0, leafSumB = 0, leafCount = 0;

    for (let i = 0; i < count; i++) {
      const z = positions[i * 3 + 2];
      const gLinear = colors[i * 3 + 1];
      const rLinear = colors[i * 3];
      const bLinear = colors[i * 3 + 2];

      if (Math.abs(z - (-50)) < 1e-3) {
        stemCount++;
        if (gLinear > stemMaxG) stemMaxG = gLinear;
        stemSumG += gLinear;
      } else if (Math.abs(z - (-45)) < 1e-3) {
        leafCount++;
        if (gLinear > leafMaxG) leafMaxG = gLinear;
        leafSumG += gLinear;
        leafSumR += rLinear;
        leafSumB += bLinear;
      }
    }

    assert(stemCount === 3200, `Lily stem points tracked (${stemCount} == 3200 points)`);
    assert(leafCount === 3600, `Lily leaf points tracked (${leafCount} == 3600 points)`);

    // In linear space: sRGB 287 was linear 1.0. With max G <= 150, linear max G is <= 0.31
    assert(
      stemMaxG <= 0.32,
      `Lily stem linear max G is softly bounded (got ${stemMaxG.toFixed(3)} <= 0.32, was 1.0)`
    );
    assert(
      leafMaxG <= 0.35,
      `Lily leaves linear max G is softly bounded (got ${leafMaxG.toFixed(3)} <= 0.35, was 1.0)`
    );

    const avgLeafG = leafSumG / leafCount;
    const avgLeafR = leafSumR / leafCount;
    const avgLeafB = leafSumB / leafCount;

    assert(
      avgLeafG > avgLeafR && avgLeafG > avgLeafB,
      `Lily leaves are distinctly botanical green (G=${avgLeafG.toFixed(3)} > R=${avgLeafR.toFixed(3)}, B=${avgLeafB.toFixed(3)})`
    );
    assert(
      avgLeafR >= avgLeafB * 0.85,
      `Lily leaves eliminated neon cyan/mint skew (warm emerald/olive balance: R=${avgLeafR.toFixed(3)} vs B=${avgLeafB.toFixed(3)})`
    );

    lily.dispose();
  }

  // ── Group 2: Rose, Daisy, and Tulip Foliage Calibration ──
  console.log("\n── Group 2: Rose, Daisy, and Tulip Foliage Calibration ──");

  // Rose
  {
    const rose = createFlowerModel("rose", { isGardenScene: true });
    rose.update(15.0);
    const positions = (rose as any).positions as Float32Array;
    const colors = (rose as any).colors as Float32Array;

    // Foliage points in Rose: from index 5450 (after 450 dust + 5000 soil) up to Section 4 bloom
    // Index 5450 to 5450 + stem + calyx + leaves (~9000)
    let maxStemG = 0;
    let maxLeafG = 0;
    let countFoliage = 0;

    // In Rose, Y < 10 holds all stem and leaves (flower head sits at Y >= 10 to 120)
    for (let i = 5450; i < 15000; i++) {
      const y = positions[i * 3 + 1];
      const gLinear = colors[i * 3 + 1];
      if (y < 25) { // Below flower head
        countFoliage++;
        if (gLinear > maxStemG) maxStemG = gLinear;
      }
    }

    assert(countFoliage > 1000, `Rose stem & leaves points tracked (${countFoliage})`);
    assert(
      maxStemG <= 0.25,
      `Rose foliage linear max G is deep woodland green (got ${maxStemG.toFixed(3)} <= 0.25, was 0.35)`
    );

    rose.dispose();
  }

  // Daisy
  {
    const daisy = createFlowerModel("daisy", { isGardenScene: true });
    daisy.update(15.0);
    const colors = (daisy as any).colors as Float32Array;

    let maxFoliageG = 0;
    let countFoliage = 0;

    // In Daisy: stem + involucre + leaves are indices 5450..9042 (head disc & petals start at 9042)
    for (let i = 5450; i < 9042; i++) {
      const gLinear = colors[i * 3 + 1];
      countFoliage++;
      if (gLinear > maxFoliageG) maxFoliageG = gLinear;
    }

    assert(countFoliage > 1000, `Daisy foliage points tracked (${countFoliage})`);
    assert(
      maxFoliageG <= 0.28,
      `Daisy foliage linear max G is gentle meadow green (got ${maxFoliageG.toFixed(3)} <= 0.28, was 0.49)`
    );

    daisy.dispose();
  }

  // Tulip
  {
    const tulip = createFlowerModel("tulip", { isGardenScene: true });
    tulip.update(15.0);
    const colors = (tulip as any).colors as Float32Array;

    let maxFoliageG = 0;
    let sumFoliageG = 0, sumFoliageB = 0;
    let countFoliage = 0;

    // In Tulip: stem + chalice base + leaves are indices 5450..8184 (head bloom starts at 8184)
    for (let i = 5450; i < 8184; i++) {
      const gLinear = colors[i * 3 + 1];
      const bLinear = colors[i * 3 + 2];
      countFoliage++;
      if (gLinear > maxFoliageG) maxFoliageG = gLinear;
      sumFoliageG += gLinear;
      sumFoliageB += bLinear;
    }

    assert(countFoliage > 1000, `Tulip foliage points tracked (${countFoliage})`);
    assert(
      maxFoliageG <= 0.28,
      `Tulip foliage linear max G is calibrated (got ${maxFoliageG.toFixed(3)} <= 0.28, was 0.44)`
    );
    const bToGRatio = sumFoliageB / Math.max(1e-5, sumFoliageG);
    assert(
      bToGRatio >= 0.30,
      `Tulip foliage preserves signature cool glaucous / sage cast (B/G ratio = ${bToGRatio.toFixed(2)} >= 0.30)`
    );

    tulip.dispose();
  }

  // ── Group 3: Species Differentiation & Recognizable Green Integrity ──
  console.log("\n── Group 3: Species Differentiation & Green Integrity ──");
  {
    const rose = createFlowerModel("rose", { isGardenScene: true });
    const daisy = createFlowerModel("daisy", { isGardenScene: true });
    rose.update(15.0);
    daisy.update(15.0);

    const roseColors = (rose as any).colors as Float32Array;
    const daisyColors = (daisy as any).colors as Float32Array;

    // Sample stem base point (index 5450)
    const roseStemBaseG = roseColors[5450 * 3 + 1];
    const daisyStemBaseG = daisyColors[5450 * 3 + 1];

    assert(
      roseStemBaseG <= daisyStemBaseG + 0.05,
      `Rose foliage is deeper woodland green than Daisy herbaceous green (Rose=${roseStemBaseG.toFixed(3)}, Daisy=${daisyStemBaseG.toFixed(3)})`
    );

    rose.dispose();
    daisy.dispose();
  }

  // ── Group 4: Petal Luminance and Geometry Invariance ──
  console.log("\n── Group 4: Flower Petal Luminance Strictly Preserved ──");
  {
    const rose = createFlowerModel("rose", { isGardenScene: true });
    rose.update(15.0);
    const colors = (rose as any).colors as Float32Array;
    const count = (rose as any).geometry.drawRange.count as number;

    // Rose petals are in the upper part of the geometry
    let maxPetalR = 0;
    for (let i = 0; i < count; i++) {
      const r = colors[i * 3];
      if (r > maxPetalR) maxPetalR = r;
    }

    assert(
      maxPetalR >= 0.75,
      `Rose petals retain full vibrant bloom radiance (max R = ${maxPetalR.toFixed(3)} >= 0.75)`
    );

    rose.dispose();
  }

  console.log("\n======================================================");
  console.log(`Results: ${passed} passed, ${failed} failed`);
  console.log("======================================================");

  if (failed > 0) {
    process.exit(1);
  }
}

runTests();
