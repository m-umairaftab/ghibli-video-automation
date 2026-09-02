import { entitySyncCommand, EntitySyncOptions } from '../shared.js';

export type LocationSyncOptions = EntitySyncOptions;

/** Same incremental-update contract as characterSyncCommand, scoped to one location. */
export async function locationSyncCommand(locationId: string, options: LocationSyncOptions): Promise<void> {
  return entitySyncCommand('location', locationId, options);
}
