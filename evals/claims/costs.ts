import type { Cost, Operation } from "../../src/handoffs.ts";

/** An invented repair-cost table: the most hours and the dearest part the insurer accepts for one operation. */
const row = (maxHours: number, maxParts: number): Cost => ({ maxHours, maxPartsCents: maxParts * 100 });

export const MAX_LABOR_RATE_CENTS = 9500;
export const COSTS: Record<Operation, Cost> = {
  front_bumper: row(3.5, 650), rear_bumper: row(3.5, 650), grille: row(1, 300), headlight: row(1.5, 700), tail_light: row(1, 350),
  hood: row(3, 800), trunk_lid: row(3.5, 850), front_fender: row(3, 450), front_door: row(4.5, 900), rear_door: row(4.5, 900),
  quarter_panel: row(14, 750), door_mirror: row(1, 350), windshield: row(3, 650), door_glass: row(1.5, 300), roof_panel: row(16, 900),
  dent_removal: row(8, 60), radiator: row(3, 450), condenser: row(2.5, 400), wheel: row(0.8, 450), airbag: row(4, 1400),
  ignition_lock: row(2, 350), paint_panel: row(4, 180), wheel_alignment: row(1.5, 40), other: row(1, 75),
};
