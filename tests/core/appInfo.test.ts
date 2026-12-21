import { describe, expect, it } from 'vitest';
import { getWorkbenchInfo } from '../../src/core/appInfo';

describe('getWorkbenchInfo', () => {
  it('returns specialized Tactics Ogre SNES v1.2 + Chronicle Valkyria 1.66 metadata', () => {
    const info = getWorkbenchInfo();

    expect(info.name).toBe(
      'Tactics Ogre – Chronicle Valkyria Translation Workbench',
    );
    expect(info.targetGame).toBe('Tactics Ogre (SNES v1.2)');
    expect(info.targetMod).toBe('Chronicle Valkyria 1.66 (TO_CV2_v166)');
    expect(info.defaultLocale).toBe('en');
  });
});
