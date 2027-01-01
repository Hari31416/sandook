import { simulateSeeds } from './sync-simulation.js';
import { it } from 'vitest';

it('random devices show the same records in the end, seeds 11 to 15', () => simulateSeeds(11, 15));
