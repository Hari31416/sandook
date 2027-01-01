import { simulateSeeds } from './sync-simulation.js';
import { it } from 'vitest';

it('random devices show the same records in the end, seeds 16 to 20', () => simulateSeeds(16, 20));
