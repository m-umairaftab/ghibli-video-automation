import { describe, it, expect, afterEach } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import { hashObject, ProjectStateManager, PROJECT_STATE_SCHEMA_VERSION } from '../src/pipeline/project-state.js';

describe('hashObject — deterministic content hashing', () => {
  it('produces the same hash regardless of key insertion order', () => {
    const a = { name: 'Hana', appearance: { age: 10, hair: 'brown' } };
    const b = { appearance: { hair: 'brown', age: 10 }, name: 'Hana' };
    expect(hashObject(a)).toBe(hashObject(b));
  });

  it('produces a different hash when any nested value changes', () => {
    const a = { name: 'Hana', appearance: { age: 10, hair: 'brown' } };
    const b = { name: 'Hana', appearance: { age: 10, hair: 'blue' } };
    expect(hashObject(a)).not.toBe(hashObject(b));
  });

  it('treats arrays order-sensitively', () => {
    const a = { tags: ['a', 'b'] };
    const b = { tags: ['b', 'a'] };
    expect(hashObject(a)).not.toBe(hashObject(b));
  });
});

describe('ProjectStateManager', () => {
  const testDir = path.resolve(process.cwd(), '.test-project-state-tmp');

  afterEach(() => {
    if (fs.existsSync(testDir)) fs.rmSync(testDir, { recursive: true, force: true });
  });

  it('initializes a fresh state file with schemaVersion and empty maps', () => {
    fs.mkdirSync(testDir, { recursive: true });
    const manager = new ProjectStateManager(testDir);
    const state = manager.initOrLoad('my-story');

    expect(state.schemaVersion).toBe(PROJECT_STATE_SCHEMA_VERSION);
    expect(state.projectId).toBe('my-story');
    expect(state.characters).toEqual({});
    expect(state.locations).toEqual({});
    expect(state.scenes).toEqual({});
    expect(fs.existsSync(manager.getFilePath())).toBe(true);
  });

  it('reuses an existing state file instead of recreating it', () => {
    fs.mkdirSync(testDir, { recursive: true });
    const manager = new ProjectStateManager(testDir);
    manager.initOrLoad('my-story');
    manager.updateCharacter('char_hana', { status: 'GENERATED', referenceImagePath: 'characters/char_hana.png' });

    const manager2 = new ProjectStateManager(testDir);
    const reloaded = manager2.initOrLoad('my-story');
    expect(reloaded.characters['char_hana'].status).toBe('GENERATED');
  });

  it('updateScene merges into an existing entry without clobbering other fields', () => {
    fs.mkdirSync(testDir, { recursive: true });
    const manager = new ProjectStateManager(testDir);
    manager.initOrLoad('my-story');
    manager.updateScene(1, { status: 'IMAGE_DONE', imagePath: 'scenes/scene-01/image.png' });
    manager.updateScene(1, { status: 'COMPLETED', videoPath: 'scenes/scene-01/video.mp4' });

    const state = manager.load();
    expect(state.scenes['1'].status).toBe('COMPLETED');
    expect(state.scenes['1'].imagePath).toBe('scenes/scene-01/image.png');
    expect(state.scenes['1'].videoPath).toBe('scenes/scene-01/video.mp4');
  });

  it('setFlowWorkspaceUrl persists across reloads and is never cleared implicitly', () => {
    fs.mkdirSync(testDir, { recursive: true });
    const manager = new ProjectStateManager(testDir);
    manager.initOrLoad('my-story');
    manager.setFlowWorkspaceUrl('https://labs.google/fx/tools/flow/project/abc-123');

    const reloaded = new ProjectStateManager(testDir).load();
    expect(reloaded.flowWorkspaceUrl).toBe('https://labs.google/fx/tools/flow/project/abc-123');

    manager.updateScene(1, { status: 'PLANNED' });
    expect(manager.load().flowWorkspaceUrl).toBe('https://labs.google/fx/tools/flow/project/abc-123');
  });

  it('refuses to silently load a state file with an incompatible schemaVersion', () => {
    fs.mkdirSync(testDir, { recursive: true });
    const manager = new ProjectStateManager(testDir);
    fs.writeFileSync(manager.getFilePath(), JSON.stringify({ schemaVersion: 999, projectId: 'x' }), 'utf-8');
    expect(() => manager.load()).toThrow(/Incompatible pipeline-state\.json schemaVersion/);
  });

  it('updateMany applies several mutations with a single load+save', () => {
    fs.mkdirSync(testDir, { recursive: true });
    const manager = new ProjectStateManager(testDir);
    manager.initOrLoad('my-story');

    manager.updateMany((state) => {
      state.characters['char_hana'] = { status: 'PENDING' };
      state.characters['char_grandmother'] = { status: 'PENDING' };
      state.scenes['1'] = { sceneNumber: 1, status: 'PLANNED', attempts: 0 };
    });

    const reloaded = manager.load();
    expect(reloaded.characters['char_hana'].status).toBe('PENDING');
    expect(reloaded.characters['char_grandmother'].status).toBe('PENDING');
    expect(reloaded.scenes['1'].status).toBe('PLANNED');
  });

  it('never deletes an existing pipeline-state.json — save only overwrites its own file in place', () => {
    fs.mkdirSync(testDir, { recursive: true });
    const manager = new ProjectStateManager(testDir);
    manager.initOrLoad('my-story');
    manager.updateCharacter('char_hana', { status: 'PENDING' });
    const filesBefore = fs.readdirSync(testDir);
    manager.updateCharacter('char_hana', { status: 'GENERATED' });
    const filesAfter = fs.readdirSync(testDir);
    expect(filesAfter).toEqual(filesBefore);
  });
});
