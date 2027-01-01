import { simulateSeeds } from './sync-simulation.js';
import { it } from 'vitest';

it('random devices show the same records in the end, seeds 6 to 10', () => simulateSeeds(6, 10));
