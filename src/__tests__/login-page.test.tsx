/**
 * Login surface suite — renders the real page and asserts the direct password
 * sign-in, one-time-code alternative, first-run setup and brand asset.
 */
import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { AuthProvider } from '@/lib/auth';
import Login from '@/pages/Login';

/**
 * Structure is what this suite asserts, not animation. happy-dom rejects the
 * cancelation of every WAAPI animation on unmount (`AbortError: The animation
 * was canceled`); Vitest surfaces those as unhandled errors and a CI runner
 * fails the run even when every assertion passes. Rendering the motion
 * primitives as plain DOM elements keeps the markup, classes and handlers that
 * the assertions below look for.
 */
vi.mock('framer-motion', async () => {
  const React = await import('react');
  const cache = new Map<string, unknown>();
  const asTag = (tag: string) => {
    if (!cache.has(tag)) {
      const Component = React.forwardRef(function MotionShim(
        props: Record<string, unknown>,
        ref: unknown,
      ) {
        const {
          children,
          initial: _initial,
          animate: _animate,
          exit: _exit,
          transition: _transition,
          variants: _variants,
          whileHover: _whileHover,
          whileTap: _whileTap,
          layout: _layout,
          layoutId: _layoutId,
          ...rest
        } = props;
        return React.createElement(tag, { ...rest, ref }, children as React.ReactNode);
      });
      cache.set(tag, Component);
    }
    return cache.get(tag);
  };
  return {
    motion: new Proxy({}, { get: (_target, tag: string) => asTag(tag) }),
    AnimatePresence: ({ children }: { children?: React.ReactNode }) => children ?? null,
  };
});

const roots: Array<ReturnType<typeof createRoot>> = [];

async function renderLogin(): Promise<HTMLElement> {
  // A fresh profile has no operator rows at all: that is the bootstrap path.
  const { db } = await import('@/lib/db');
  const hasUsers = (await db.users.count()) > 0;
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  roots.push(root);
  root.render(
    createElement(
      MemoryRouter,
      { initialEntries: ['/login'] },
      createElement(AuthProvider, null, createElement(Login)),
    ),
  );
  // let the auth provider's async bootstrap probe settle
  await new Promise((r) => setTimeout(r, hasUsers ? 60 : 250));
  return container;
}

beforeEach(async () => {
  const { db } = await import('@/lib/db');
  await Promise.all([db.users.clear(), db.preferences.clear(), db.telegramLinks.clear(), db.otpChallenges.clear()]);
  // An existing operator keeps the screen on the sign-in step (no bootstrap).
  await db.users.add({
    username: 'floor.op',
    password: 'x',
    role: 'operator',
    displayName: 'Floor Operator',
    createdAt: new Date().toISOString(),
    email: 'ops@yesi.ae',
  });
});

afterEach(async () => {
  for (const root of roots.splice(0)) root.unmount();
  document.body.innerHTML = '';
});

describe('login page', () => {
  it('renders a direct username and password sign-in', async () => {
    const el = await renderLogin();
    expect(el.textContent).toContain('YESI-WMS');
    expect(el.textContent).toContain('Log in');
    expect(el.querySelector('h1')?.textContent).toBe('YESI-WMS');

    expect(el.querySelector('input[autocomplete="username"]')).not.toBeNull();
    expect(el.querySelector('input[autocomplete="current-password"]')).not.toBeNull();
    expect(el.querySelector('label[for="login-username"]')).not.toBeNull();
    expect(el.querySelector('label[for="login-password"]')).not.toBeNull();
    expect(el.querySelector('select[name="warehouse"]')).not.toBeNull();
    expect(
      Array.from(el.querySelectorAll('button')).some((b) => /^Sign in$/i.test((b.textContent ?? '').trim())),
    ).toBe(true);
  });

  it('offers a one-time-code alternative without obscuring the direct sign-in', async () => {
    const el = await renderLogin();
    const alternative = Array.from(el.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('one-time code'),
    );
    expect(alternative).toBeTruthy();
    alternative!.click();
    await new Promise((r) => setTimeout(r, 30));
    const identifierInput = el.querySelector<HTMLInputElement>(
      'input[placeholder="Email, Telegram or phone number"]',
    );
    expect(identifierInput).not.toBeNull();
    expect(identifierInput?.getAttribute('aria-label')).toBe('Email, Telegram or phone number');
    expect(el.querySelector<HTMLButtonElement>('button[type="submit"]')?.textContent?.toLowerCase()).toContain(
      'get code',
    );
    expect(el.textContent).toContain('No password needed');
    expect(el.textContent).toMatch(/@[\w_]*WMS/i);
  });

  it('refuses an invalid phone number before any delivery attempt', async () => {
    const el = await renderLogin();
    Array.from(el.querySelectorAll('button'))
      .find((b) => b.textContent?.includes('one-time code'))
      ?.click();
    await new Promise((r) => setTimeout(r, 30));
    const input = el.querySelector<HTMLInputElement>('input[placeholder="Email, Telegram or phone number"]')!;
    input.value = '+971 5';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    el.querySelector<HTMLButtonElement>('button[type="submit"]')!.click();
    await new Promise((r) => setTimeout(r, 40));
    expect(el.textContent).toMatch(/not a valid international number|Enter your/i);
  });

  /**
   * The Playwright smoke spec (`e2e/smoke.spec.ts`) cannot run in this sandbox
   * (no browser download), so the exact hooks it drives are pinned here instead.
   * If any of these change, that spec breaks on CI — assert them in the suite
   * that does run.
   */
  it('keeps the DOM contract the Playwright smoke spec drives', async () => {
    // ── bootstrap mode: the smoke spec only enters bootstrap from this heading ──
    const { db } = await import('@/lib/db');
    await db.users.clear();
    await db.preferences.clear();

    const bootstrapView = await renderLogin();
    const h1 = bootstrapView.querySelector('h1');
    const h2 = bootstrapView.querySelector('h2');
    expect(h1?.textContent, 'the <h1> is the brand lockup, not the mode').toBe('YESI-WMS');
    expect(h2?.textContent, 'the card <h2> names the mode').toMatch(/First-run setup/i);
    expect(bootstrapView.textContent).toContain(`Create the first administrator for`);

    // Placeholders the spec fills by value.
    for (const placeholder of ['Admin', 'Floor Administrator', 'ops@yesi.ae']) {
      expect(
        bootstrapView.querySelector(`input[placeholder="${placeholder}"]`),
        `bootstrap field ${placeholder}`,
      ).not.toBeNull();
    }
    expect((bootstrapView.querySelector('input[autocomplete="username"]') as HTMLInputElement)?.value).toBe('Admin');
    expect(bootstrapView.textContent).toContain('Generate strong password');
    // Two new-password inputs, in order: the password and its confirmation.
    expect(bootstrapView.querySelectorAll('input[autocomplete="new-password"]')).toHaveLength(2);

    // The warehouse selector must expose a pre-filled value: the spec asserts
    // `inputValue().length > 0` before enabling the button.
    const scope = bootstrapView.querySelector('select') as HTMLSelectElement | null;
    expect(scope).not.toBeNull();
    const selected = scope!.selectedOptions[0]?.getAttribute('value') ?? scope!.value;
    expect(selected.length, 'warehouse scope is pre-filled').toBeGreaterThan(0);

    // The shipped label is "Create administrator" (the banner above it says
    // "Create the first administrator for …"); the smoke spec matches the button.
    expect(
      Array.from(bootstrapView.querySelectorAll('button')).some((b) =>
        /Create administrator/i.test(b.textContent ?? ''),
      ),
    ).toBe(true);

    // ── sign-in mode: direct password access with an OTP alternative ────────────
    for (const root of roots.splice(0)) root.unmount();
    document.body.innerHTML = '';
    await db.users.add({
      username: 'floor.op',
      password: 'x',
      role: 'operator',
      displayName: 'Floor Operator',
      createdAt: new Date().toISOString(),
      email: 'ops@yesi.ae',
    });

    const signInView = await renderLogin();
    expect(signInView.querySelector('h2')?.textContent).toMatch(/Log in/i);
    expect(signInView.querySelector('input[autocomplete="username"]')).not.toBeNull();

    expect(
      signInView.querySelector('input[autocomplete="current-password"]'),
      'the default sign-in must expose the password field',
    ).not.toBeNull();
    expect(
      Array.from(signInView.querySelectorAll('button')).some((b) =>
        /^Sign in$/i.test((b.textContent ?? '').trim()),
      ),
      'password step must have an exact "Sign in" button',
    ).toBe(true);
  });

  it('ships the 3D brand mark as a local asset', async () => {
    const el = await renderLogin();
    const img = el.querySelector<HTMLImageElement>('img[alt="YESI-WMS isometric mark"]');
    expect(img).not.toBeNull();
    expect(img?.getAttribute('src')).toBe('/brand/yesi-mark-3d.png');
  });
});
