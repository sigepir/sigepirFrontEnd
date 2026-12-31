import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SspHeaderComponent } from './header.component';

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (key: string) => (map.has(key) ? map.get(key)! : null),
    key: (index: number) => Array.from(map.keys())[index] ?? null,
    removeItem: (key: string) => {
      map.delete(key);
    },
    setItem: (key: string, value: string) => {
      map.set(key, String(value));
    },
  };
}

describe('SspHeaderComponent', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', createMemoryStorage());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('renders SIGEPIR institutional identity and alert badge without global search (S-02 / S-35)', () => {
    TestBed.configureTestingModule({
      imports: [SspHeaderComponent],
      providers: [provideRouter([])],
    });

    const fixture = TestBed.createComponent(SspHeaderComponent);
    fixture.componentRef.setInput('criticalAlertsCount', 3);
    fixture.detectChanges();

    const text = fixture.nativeElement.textContent as string;
    expect(text).toContain('SIGEPIR');
    expect(text).toContain('Sistema Georreferenciado de Seguimiento de Proyectos de Inversión y Riesgos');
    expect(text).toContain('3');
    expect(fixture.nativeElement.querySelector('input[type="search"]')).toBeNull();
  });
});
