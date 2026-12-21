import { describe, expect, it } from 'vitest';
import { PatchError } from '../../src/adapters/patchAdapter';
import {
  CreateProjectRequestSchema,
  RegisterBaseRomRequestSchema,
  toIpcError,
} from '../../src/core/ipcTypes';
import { PathSecurityError } from '../../src/core/storage';

describe('ipcTypes boundary validation and error mapping', () => {
  it('validates IPC payloads and rejects empty strings', () => {
    expect(
      CreateProjectRequestSchema.parse({
        projectDir: '/tmp/proj',
        name: 'My Project',
      }),
    ).toEqual({ projectDir: '/tmp/proj', name: 'My Project' });

    expect(() =>
      CreateProjectRequestSchema.parse({ projectDir: '   ', name: 'Valid' }),
    ).toThrow();

    expect(() =>
      RegisterBaseRomRequestSchema.parse({
        projectDir: '/tmp/proj',
        romFilePath: '',
      }),
    ).toThrow();
  });

  it('maps domain and validation errors into structured IPC error payloads', () => {
    expect(toIpcError(new PathSecurityError('Blocked traversal'))).toEqual({
      code: 'PATH_OUTSIDE_PROJECT',
      message: 'Blocked traversal',
    });

    expect(toIpcError(new PatchError('INVALID_IPS_HEADER', 'Bad IPS'))).toEqual(
      {
        code: 'INVALID_IPS_HEADER',
        message: 'Bad IPS',
      },
    );

    const parsed = CreateProjectRequestSchema.safeParse({
      projectDir: '',
      name: '',
    });
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      const mapped = toIpcError(parsed.error);
      expect(mapped.code).toBe('VALIDATION_ERROR');
      expect(mapped.message.length).toBeGreaterThan(0);
    }
  });
});
