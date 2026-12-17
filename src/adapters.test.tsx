// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot as reactRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { createApp as vueApp, createSSRApp, h, nextTick } from 'vue';
import { renderToString as renderVue } from 'vue/server-renderer';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createFormController } from './controller';
import { CanardForm, FieldInput, useCanardForm as useReactForm } from './react';
import {
    CanardForm as VueCanardForm,
    useCanardForm as useVueForm,
} from './vue';

(
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

// Unmounted after each test, like a page would: each form gives back its ids (cf-, cf-2-…)
const mounted: Array<() => void> = [];
afterEach(() => mounted.splice(0).forEach((unmount) => unmount()));
const createRoot = (container: Element) => {
    const root = reactRoot(container);
    mounted.push(() => act(() => root.unmount()));
    return root;
};
const createApp: typeof vueApp = (...args) => {
    const app = vueApp(...args);
    mounted.push(() => app.unmount());
    return app;
};

const definition = {
    id: 'f1',
    locale: 'fr',
    open: true,
    fields: [
        { key: 'subject', type: 'select', label: 'Objet', required: true },
        {
            key: 'budget',
            type: 'number',
            label: 'Budget',
            required: true,
            visible_if: {
                match: 'all' as const,
                conditions: [
                    { field: 'subject', operator: 'equals', value: 'quote' },
                ],
            },
        },
    ],
};
const json = (status: number, body: unknown) =>
    Promise.resolve(new Response(JSON.stringify(body), { status }));

describe('form controller', () => {
    it('follows conditions and maps field errors by key', async () => {
        const fetch = vi.fn<typeof globalThis.fetch>().mockReturnValue(
            json(422, {
                error: 'validation_failed',
                errors: { 'answers.budget': ['Requis'] },
            }),
        );
        const form = createFormController('f1', { definition, fetch });

        expect(form.isVisible('budget')).toBe(false);
        form.setAnswers({ subject: 'quote' });
        expect(form.isVisible('budget')).toBe(true);

        expect(await form.submit({ subject: 'quote' })).toBeNull();
        expect(form.getState().errors).toEqual({ budget: 'Requis' });
        expect(form.getState().status).toBe('error');
    });
});

describe('React adapter', () => {
    it('renders on the server without fetching, then sends from the browser', async () => {
        const fetch = vi.fn<typeof globalThis.fetch>();
        function Contact() {
            const form = useReactForm('f1', { definition, fetch });
            return createElement(
                'form',
                null,
                form.isVisible('budget') ? 'avec budget' : 'sans budget',
            );
        }

        expect(renderToString(createElement(Contact))).toContain('sans budget');
        expect(fetch).not.toHaveBeenCalled();

        fetch.mockReturnValue(json(201, { submission_id: 's1' }));
        const container = document.createElement('div');
        let api: ReturnType<typeof useReactForm> | undefined;
        function Probe() {
            api = useReactForm('f1', { definition, fetch });
            return null;
        }
        await act(async () =>
            createRoot(container).render(createElement(Probe)),
        );
        await act(async () => {
            await api!.submit({ subject: 'other' });
        });
        expect(api!.status).toBe('sent');
        expect(api!.submissionId).toBe('s1');
    });
});

describe('Vue adapter', () => {
    it('loads the fields on mount and exposes reactive state', async () => {
        const fetch = vi
            .fn<typeof globalThis.fetch>()
            .mockReturnValueOnce(json(200, definition))
            .mockReturnValueOnce(json(201, { submission_id: 's2' }));
        let api: ReturnType<typeof useVueForm> | undefined;
        createApp({
            setup() {
                api = useVueForm('f1', { fetch });
                return () => h('p', api!.status.value);
            },
        }).mount(document.createElement('div'));

        await vi.waitFor(() => expect(api!.definition.value?.id).toBe('f1'));
        expect(api!.isVisible('budget')).toBe(false);
        await api!.submit({ subject: 'other' });
        await nextTick();
        expect(api!.status.value).toBe('sent');
    });
});

describe('CanardForm components', () => {
    const published = {
        id: 'f1',
        locale: 'fr',
        open: true,
        submit_label: 'Envoyer la demande',
        success_message: 'Merci !',
        fields: [
            { key: 'email', type: 'email', label: 'E-mail', required: true },
            {
                key: 'subject',
                type: 'select',
                label: 'Objet',
                required: true,
                options: [
                    { value: 'quote', label: 'Devis' },
                    { value: 'other', label: 'Autre' },
                ],
            },
            {
                key: 'budget',
                type: 'number',
                label: 'Budget',
                required: true,
                visible_if: {
                    match: 'all' as const,
                    conditions: [
                        {
                            field: 'subject',
                            operator: 'equals',
                            value: 'quote',
                        },
                    ],
                },
            },
        ],
    };

    it('React: builds the published form, follows conditions, lets you replace a field', async () => {
        const fetch = vi
            .fn<typeof globalThis.fetch>()
            .mockReturnValue(json(201, { submission_id: 's1' }));
        const container = document.createElement('div');
        document.body.append(container);

        await act(async () =>
            createRoot(container).render(
                createElement(CanardForm, {
                    formId: 'f1',
                    definition: published,
                    fetch,
                    classes: { form: 'contact' },
                    renderField: ({ field, children }) =>
                        field.key === 'email'
                            ? createElement(
                                  'div',
                                  { className: 'my-email' },
                                  createElement(FieldInput, { field }),
                              )
                            : children,
                }),
            ),
        );

        const form = container.querySelector('form')!;
        expect(form.className).toBe('contact');
        expect(
            form.querySelector('.my-email input[name="email"]'),
        ).not.toBeNull();
        expect(form.querySelector('[data-key="budget"]')).toBeNull();
        expect(form.querySelector('button')!.textContent).toBe(
            'Envoyer la demande',
        );

        const subject = form.querySelector('select')!;
        await act(async () => {
            subject.value = 'quote';
            subject.dispatchEvent(new Event('change', { bubbles: true }));
        });
        expect(
            form.querySelector('[data-key="budget"] input[name="budget"]'),
        ).not.toBeNull();

        (form.querySelector('input[name="email"]') as HTMLInputElement).value =
            'a@b.fr';
        await act(async () => {
            form.dispatchEvent(
                new Event('submit', { bubbles: true, cancelable: true }),
            );
        });
        await vi.waitFor(() =>
            expect(container.textContent).toContain('Merci !'),
        );
        container.remove();
    });

    it('Vue: builds the form and exposes a field slot', async () => {
        const fetch = vi
            .fn<typeof globalThis.fetch>()
            .mockReturnValueOnce(json(200, published));
        const root = document.createElement('div');
        createApp({
            render: () =>
                h(VueCanardForm, { formId: 'f1', fetch } as never, {
                    field: ({
                        field,
                        input,
                    }: {
                        field: { key: string };
                        input: () => unknown;
                    }) =>
                        field.key === 'email'
                            ? h('div', { class: 'my-email' }, [
                                  input() as never,
                              ])
                            : undefined,
                }),
        }).mount(root);

        await vi.waitFor(() =>
            expect(root.querySelector('form')).not.toBeNull(),
        );
        expect(
            root.querySelector('.my-email input[name="email"]'),
        ).not.toBeNull();
        expect(
            root.querySelector('[data-key="subject"] select'),
        ).not.toBeNull();
        expect(root.querySelector('[data-key="budget"]')).toBeNull();
    });

    it('Vue: keeps what the visitor typed after a refused submission', async () => {
        const fetch = vi
            .fn<typeof globalThis.fetch>()
            .mockReturnValueOnce(json(200, published))
            .mockReturnValueOnce(
                json(429, { error: 'rate_limited', message: 'Trop d’envois.' }),
            );
        const root = document.createElement('div');
        createApp({
            render: () => h(VueCanardForm, { formId: 'f1', fetch } as never),
        }).mount(root);
        await vi.waitFor(() =>
            expect(root.querySelector('form')).not.toBeNull(),
        );
        const email = root.querySelector<HTMLInputElement>(
            'input[name="email"]',
        )!;
        email.value = 'marie@example.com';
        root.querySelector('form')!.dispatchEvent(
            new Event('submit', { cancelable: true }),
        );

        await vi.waitFor(() =>
            expect(root.textContent).toContain('Trop d’envois.'),
        );
        expect(email.value).toBe('marie@example.com');
    });

    const stepped = {
        ...published,
        steps: [
            { key: 'who', title: 'Vous', fields: ['email'] },
            {
                key: 'what',
                title: 'Votre demande',
                fields: ['subject', 'budget'],
            },
        ],
    };

    it('React: shows one step at a time and checks it before moving on', async () => {
        const container = document.createElement('div');
        document.body.append(container);
        const fetch = vi.fn<typeof globalThis.fetch>();
        await act(async () =>
            createRoot(container).render(
                createElement(CanardForm, {
                    formId: 'f1',
                    definition: stepped,
                    fetch,
                }),
            ),
        );
        const visibleStep = () =>
            container.querySelector<HTMLElement>('section:not([hidden])')!;
        const click = (selector: string) =>
            act(async () =>
                container.querySelector<HTMLButtonElement>(selector)!.click(),
            );

        expect(container.querySelector('.cf-progress')!.textContent).toBe(
            'Étape 1 sur 2',
        );
        expect(visibleStep().dataset.step).toBe('who');
        expect(container.querySelector('button[type="submit"]')).toBeNull();

        await click('.cf-next');
        expect(visibleStep().dataset.step).toBe('who');

        container.querySelector<HTMLInputElement>(
            'input[name="email"]',
        )!.value = 'a@b.fr';
        await click('.cf-next');
        expect(visibleStep().dataset.step).toBe('what');
        expect(document.activeElement).toBe(
            container.querySelector('#cf-step-what'),
        );
        expect(document.activeElement!.textContent).toBe(
            'Étape 2 sur 2 Votre demande',
        );
        expect(container.querySelector('button[type="submit"]')).not.toBeNull();

        await click('.cf-previous');
        expect(visibleStep().dataset.step).toBe('who');

        // Enter on an intermediate step moves on, it does not send
        await act(async () =>
            container
                .querySelector('form')!
                .dispatchEvent(
                    new Event('submit', { bubbles: true, cancelable: true }),
                ),
        );
        expect(visibleStep().dataset.step).toBe('what');
        expect(fetch).not.toHaveBeenCalled();
        container.remove();
    });

    it('Your HTML: Next from a button checks the current section, Enter moves on', async () => {
        const form = createFormController('f1', {
            definition: stepped,
            fetch: vi.fn(),
        });
        const element = document.createElement('form');
        element.innerHTML =
            '<section data-step="who"><input name="email" required></section>' +
            '<section data-step="what"><select name="subject"></select></section><button type="button">Suivant</button>';
        const button = element.querySelector('button')!;

        expect(form.next(button)).toBe(false);
        element.querySelector('input')!.value = 'a@b.fr';
        expect(
            await form.handleSubmit({
                preventDefault() {},
                currentTarget: element,
            }),
        ).toBeNull();
        expect(form.isStep('what')).toBe(true);
    });

    it('goes back to the step of a field refused by the server', async () => {
        const fetch = vi.fn<typeof globalThis.fetch>().mockReturnValue(
            json(422, {
                error: 'validation_failed',
                errors: { 'answers.email': ['Adresse refusée'] },
            }),
        );
        const form = createFormController('f1', { definition: stepped, fetch });
        form.next();
        expect(form.getState().step).toBe(1);

        await form.submit({ email: 'a@b.fr', subject: 'other' });
        expect(form.getState().step).toBe(0);
        expect(form.getState().errors).toEqual({ email: 'Adresse refusée' });
    });

    it('Vue: shows one step at a time', async () => {
        const root = document.createElement('div');
        document.body.append(root);
        const fetch = vi.fn<typeof globalThis.fetch>();
        createApp({
            render: () =>
                h(VueCanardForm, {
                    formId: 'f1',
                    definition: stepped,
                    fetch,
                } as never),
        }).mount(root);
        await nextTick();
        const visibleStep = () =>
            root.querySelector<HTMLElement>('section:not([hidden])')!;

        expect(visibleStep().dataset.step).toBe('who');
        root.querySelector<HTMLInputElement>('input[name="email"]')!.value =
            'a@b.fr';
        root.querySelector<HTMLButtonElement>('.cf-next')!.click();
        await nextTick();
        expect(visibleStep().dataset.step).toBe('what');
        expect(visibleStep().getAttribute('aria-labelledby')).toBe(
            'cf-step-what',
        );
        expect(visibleStep().querySelector('.cf-progress')!.textContent).toBe(
            'Étape 2 sur 2',
        );
        // The step title takes the focus: "Step 2 of 2" is read out
        await nextTick();
        expect(document.activeElement).toBe(
            root.querySelector('#cf-step-what'),
        );

        root.querySelector<HTMLButtonElement>('.cf-previous')!.click();
        await nextTick();
        expect(visibleStep().dataset.step).toBe('who');

        // Enter on an intermediate step moves on, it does not send
        root.querySelector('form')!.dispatchEvent(
            new Event('submit', { cancelable: true }),
        );
        await nextTick();
        expect(visibleStep().dataset.step).toBe('what');
        expect(fetch).not.toHaveBeenCalled();
    });

    it('renders the whole form on the server when the fields are passed (Next.js, Nuxt)', async () => {
        const fetch = vi.fn<typeof globalThis.fetch>();
        const react = renderToString(
            createElement(CanardForm, {
                formId: 'f1',
                definition: stepped,
                fetch,
            }),
        );
        expect(react).toContain('Étape 1 sur 2');
        expect(react).toContain('name="email"');

        const vue = await renderVue(
            createSSRApp({
                render: () =>
                    h(VueCanardForm, {
                        formId: 'f1',
                        definition: stepped,
                        fetch,
                    } as never),
            }),
        );
        expect(vue).toContain('Étape 1 sur 2');
        expect(vue).toContain('name="email"');
        expect(fetch).not.toHaveBeenCalled();
    });
});

describe('form title in the components', () => {
    const titled = { ...definition, title: 'Demande de devis' };

    it('React: shows the title when showTitle is set', () => {
        const html = (props: object) =>
            renderToString(
                createElement(CanardForm, {
                    formId: 'f1',
                    definition: titled,
                    ...props,
                }),
            );
        expect(html({})).not.toContain('Demande de devis');
        expect(html({ showTitle: true, titleTag: 'h3' })).toContain(
            '<form class="cf-form" lang="fr" aria-labelledby="cf-form-title"><h3 id="cf-form-title" class="cf-title">Demande de devis</h3>',
        );
    });

    it('Vue: shows the title when showTitle is set', async () => {
        const html = (props: object) =>
            renderVue(
                createSSRApp({
                    render: () =>
                        h(VueCanardForm, {
                            formId: 'f1',
                            definition: titled,
                            ...props,
                        } as never),
                }),
            );
        expect(await html({})).not.toContain('Demande de devis');
        expect(await html({ showTitle: true, titleTag: 'h3' })).toContain(
            'aria-labelledby="cf-form-title"><h3 id="cf-form-title" class="cf-title">Demande de devis</h3>',
        );
    });
});

describe('accessibility of the components', () => {
    const fields = {
        id: 'f1',
        locale: 'en',
        open: true,
        hcaptcha: null,
        fields: [
            {
                key: 'email',
                type: 'email',
                label: 'E-mail',
                help: 'Work address',
                required: true,
            },
            {
                key: 'size',
                type: 'radio',
                label: 'Size',
                required: true,
                options: [{ value: 's', label: 'S' }],
            },
            {
                key: 'docs',
                type: 'file',
                label: 'Documents',
                required: false,
                rules: { max_size: 5, accept: ['pdf'] },
            },
            {
                key: 'zip',
                type: 'text',
                label: 'Postcode',
                required: false,
                autocomplete: 'postal-code',
            },
        ],
    };
    const refused = () =>
        json(422, {
            error: 'validation_failed',
            errors: {
                'answers.email': ['Invalid address.'],
                'answers.size': ['Pick a size.'],
            },
        });
    const mounts = {
        React: async (root: HTMLElement, fetch: typeof globalThis.fetch) => {
            await act(async () =>
                createRoot(root).render(
                    createElement(CanardForm, {
                        formId: 'f1',
                        definition: fields,
                        fetch,
                    }),
                ),
            );
            return (run: () => void) => act(async () => run());
        },
        Vue: async (root: HTMLElement, fetch: typeof globalThis.fetch) => {
            createApp({
                render: () =>
                    h(VueCanardForm, {
                        formId: 'f1',
                        definition: fields,
                        fetch,
                    } as never),
            }).mount(root);
            await nextTick();
            return async (run: () => void) => {
                run();
                await nextTick();
            };
        },
    };

    it.each(Object.entries(mounts))(
        '%s: language, required marks, linked help, errors summed up and focused, thank-you message focused',
        async (_name, mount) => {
            const fetch = vi
                .fn<typeof globalThis.fetch>()
                .mockReturnValueOnce(refused())
                .mockReturnValueOnce(json(201, { submission_id: 's1' }));
            const root = document.createElement('div');
            document.body.append(root);
            const run = await mount(root, fetch);
            const form = root.querySelector('form')!;
            const email = form.querySelector('#cf-email')!;
            const size = form.querySelector('#cf-size')!;

            expect(form.lang).toBe('en');
            expect(form.querySelector('.cf-required-notice')!.textContent).toBe(
                'Fields marked with an asterisk (*) are required.',
            );
            expect(
                form.querySelector(
                    'label[for="cf-email"] [aria-hidden="true"]',
                )!.textContent,
            ).toBe('*');
            expect(email.getAttribute('autocomplete')).toBe('email');
            expect(email.getAttribute('aria-describedby')).toBe(
                'cf-email-help',
            );
            expect(
                form.querySelector('#cf-zip')!.getAttribute('autocomplete'),
            ).toBe('postal-code');
            expect(form.querySelector('#cf-size-label')!.tagName).toBe('SPAN');
            expect(size.getAttribute('role')).toBe('radiogroup');
            expect(size.getAttribute('aria-required')).toBe('true');
            expect(
                form.querySelector<HTMLInputElement>('[name="size"]')!.required,
            ).toBe(true);
            expect(
                form
                    .querySelector('#cf-docs')!
                    .getAttribute('aria-describedby'),
            ).toBe('cf-docs-hint');
            expect(form.querySelector('#cf-docs-hint')!.textContent).toBe(
                'Up to 1 file of 5 MB. Accepted formats: PDF.',
            );

            await run(() =>
                form.dispatchEvent(
                    new Event('submit', { bubbles: true, cancelable: true }),
                ),
            );
            const summary = await vi.waitFor(() => {
                const node = form.querySelector('.cf-error-summary')!;
                expect(document.activeElement).toBe(node);
                return node;
            });
            expect(summary.querySelector('p')!.textContent).toBe(
                'The form contains 2 errors.',
            );
            expect(
                [...summary.querySelectorAll('a')].map((link) => [
                    link.getAttribute('href'),
                    link.textContent,
                ]),
            ).toEqual([
                ['#cf-email', 'E-mail: Invalid address.'],
                ['#cf-size', 'Size: Pick a size.'],
            ]);
            expect(email.getAttribute('aria-invalid')).toBe('true');
            expect(email.getAttribute('aria-describedby')).toBe(
                'cf-email-help cf-email-error',
            );
            expect(form.querySelector('#cf-email-error')!.textContent).toBe(
                'Invalid address.',
            );
            expect(size.getAttribute('aria-invalid')).toBe('true');

            await run(() => summary.querySelectorAll('a')[1].click());
            await vi.waitFor(() =>
                expect(document.activeElement).toBe(
                    size.querySelector('input'),
                ),
            );

            await run(() =>
                form.dispatchEvent(
                    new Event('submit', { bubbles: true, cancelable: true }),
                ),
            );
            await vi.waitFor(() =>
                expect(document.activeElement?.className).toBe('cf-success'),
            );
            expect(document.activeElement!.getAttribute('role')).toBe('status');
            root.remove();
        },
    );

    it('asks for the anti-robot check instead of sending when its token is missing', async () => {
        const fetch = vi.fn<typeof globalThis.fetch>();
        const form = createFormController('f1', {
            definition: {
                ...fields,
                hcaptcha: {
                    sitekey: 'k',
                    script: 'https://js.hcaptcha.com/1/api.js',
                },
            },
            fetch,
        });
        const element = document.createElement('form');
        element.innerHTML = '<textarea name="h-captcha-response"></textarea>';

        expect(
            await form.handleSubmit({
                preventDefault() {},
                currentTarget: element,
            }),
        ).toBeNull();
        expect(form.getState().captchaError).toBe(
            'Check the verification box before sending.',
        );
        expect(fetch).not.toHaveBeenCalled();
    });
});

describe('closed or unavailable form', () => {
    const closed = {
        id: 'f1',
        locale: 'en',
        open: false,
        closed_message: 'Registrations are closed, see you in March.',
        fields: [],
    };

    it('React and Vue show the message set on the form', async () => {
        const container = document.createElement('div');
        await act(async () =>
            createRoot(container).render(
                createElement(CanardForm, { formId: 'f1', definition: closed }),
            ),
        );
        expect(container.querySelector('.cf-closed')!.textContent).toBe(
            closed.closed_message,
        );

        const vue = document.createElement('div');
        createApp({
            render: () =>
                h(VueCanardForm, { formId: 'f1', definition: closed }),
        }).mount(vue);
        expect(vue.querySelector('.cf-closed')!.textContent).toBe(
            closed.closed_message,
        );
    });

    it('React and Vue show a fallback when the form cannot be loaded', async () => {
        const fetch = vi
            .fn<typeof globalThis.fetch>()
            .mockRejectedValue(new TypeError('Failed to fetch'));
        const container = document.createElement('div');
        await act(async () =>
            createRoot(container).render(
                createElement(CanardForm, {
                    formId: 'f1',
                    lang: 'fr',
                    fetch,
                    loading: 'Loading…',
                }),
            ),
        );
        await vi.waitFor(() =>
            expect(
                container.querySelector('.cf-unavailable')!.textContent,
            ).toBe(
                "Ce formulaire ne peut pas s'afficher pour le moment. Réessayez plus tard.",
            ),
        );

        const vue = document.createElement('div');
        createApp({
            render: () =>
                h(VueCanardForm, {
                    formId: 'f1',
                    fetch,
                    messages: { unavailable: 'Try again tomorrow.' },
                } as never),
        }).mount(vue);
        await vi.waitFor(() =>
            expect(vue.querySelector('.cf-unavailable')!.textContent).toBe(
                'Try again tomorrow.',
            ),
        );
    });
});

describe('several components on one page', () => {
    /** Each id once on the page, each reference (for, aria-*, href) pointing inside its own form. */
    const expectOwnIds = () => {
        const ids = [...document.querySelectorAll('[id]')].map(
            (node) => node.id,
        );
        expect(new Set(ids).size).toBe(ids.length);
        for (const form of document.querySelectorAll('form')) {
            const linking = form.querySelectorAll(
                '[for], [aria-labelledby], [aria-describedby], a[href^="#"]',
            );
            for (const node of [form, ...linking]) {
                const refs = [
                    node.getAttribute('for'),
                    node.getAttribute('aria-labelledby'),
                    node.getAttribute('aria-describedby'),
                    node.getAttribute('href')?.slice(1),
                ].flatMap((value) => value?.split(' ') ?? []);
                for (const id of refs) {
                    expect(
                        form.querySelector(`[id="${id}"]`),
                        id,
                    ).not.toBeNull();
                }
            }
        }
    };
    const page = {
        id: 'f1',
        locale: 'en',
        open: true,
        title: 'Contact',
        hcaptcha: { sitekey: 'k', script: 'https://js.hcaptcha.com/1/api.js' },
        fields: [
            {
                key: 'email',
                type: 'email',
                label: 'E-mail',
                required: true,
                help: 'Work',
            },
            { key: 'note', type: 'text', label: 'Note', required: false },
            {
                key: 'topic',
                type: 'radio',
                label: 'Topic',
                required: false,
                options: [{ value: 'a', label: 'A' }],
            },
        ],
        steps: [
            { key: 'who', title: 'You', fields: ['email', 'note'] },
            { key: 'what', title: 'Request', fields: ['topic'] },
        ],
    };
    // A field rendered by the site: its control and its own message, with the ids of its form
    const own = (id: string, control: unknown, error?: string) => [
        control,
        error ? h('p', { id: `${id}-error` }, error) : null,
    ];
    const mounts = {
        React: async (root: HTMLElement, fetch: typeof globalThis.fetch) => {
            await act(async () =>
                createRoot(root).render(
                    createElement(CanardForm, {
                        formId: 'f1',
                        definition: page,
                        fetch,
                        showTitle: true,
                        renderField: ({ field, error, children, id }) =>
                            field.key === 'note'
                                ? createElement(
                                      'div',
                                      null,
                                      createElement(FieldInput, {
                                          field,
                                          error,
                                      }),
                                      error
                                          ? createElement(
                                                'p',
                                                { id: `${id}-error` },
                                                error,
                                            )
                                          : null,
                                  )
                                : children,
                    }),
                ),
            );
            return (run: () => void) => act(async () => run());
        },
        Vue: async (root: HTMLElement, fetch: typeof globalThis.fetch) => {
            createApp({
                render: () =>
                    h(
                        VueCanardForm,
                        {
                            formId: 'f1',
                            definition: page,
                            fetch,
                            showTitle: true,
                        } as never,
                        {
                            field: (slot: {
                                field: { key: string };
                                error?: string;
                                input: () => unknown;
                                id: string;
                            }) =>
                                slot.field.key === 'note'
                                    ? h(
                                          'div',
                                          own(
                                              slot.id,
                                              slot.input(),
                                              slot.error,
                                          ) as never,
                                      )
                                    : undefined,
                        },
                    ),
            }).mount(root);
            await nextTick();
            return async (run: () => void) => {
                run();
                await nextTick();
            };
        },
    };

    it.each(Object.entries(mounts))(
        '%s: never share an id, captcha and refusals included',
        async (_name, mount) => {
            (window as unknown as { hcaptcha: unknown }).hcaptcha = {
                render: (container: HTMLElement) => {
                    container.innerHTML =
                        '<textarea name="h-captcha-response"></textarea>';
                    return 'w';
                },
                reset: () => undefined,
            };
            document.body.innerHTML = '';
            const fetch = vi.fn<typeof globalThis.fetch>(() =>
                json(422, {
                    error: 'validation_failed',
                    errors: {
                        'answers.email': ['Taken'],
                        'answers.note': ['Too short'],
                        'answers.topic': ['Pick one'],
                    },
                }),
            );
            const roots = [
                document.createElement('div'),
                document.createElement('div'),
            ];
            document.body.append(...roots);
            const runs = [
                await mount(roots[0], fetch),
                await mount(roots[1], fetch),
            ];
            expect(roots[1].querySelector('input[type="email"]')!.id).toBe(
                'cf-2-email',
            );
            expect(roots[1].querySelector('input[name="note"]')!.id).toBe(
                'cf-2-note',
            );

            const forms = roots.map((root) => root.querySelector('form')!);
            const each = async (step: (form: HTMLFormElement) => void) => {
                for (const [index, form] of forms.entries()) {
                    await runs[index](() => step(form));
                }
            };
            const submit = (form: HTMLFormElement) =>
                form.dispatchEvent(
                    new Event('submit', { bubbles: true, cancelable: true }),
                );
            await each((form) => {
                form.querySelector<HTMLInputElement>(
                    'input[type="email"]',
                )!.value = 'a@b.fr';
                form.querySelector<HTMLButtonElement>('.cf-next')!.click();
            });
            await vi.waitFor(() =>
                expect(
                    document.querySelectorAll('.cf-captcha textarea'),
                ).toHaveLength(2),
            );
            // No token: the captcha message in each form
            await each(submit);
            expect(
                document.querySelectorAll('[id$="captcha-error"]'),
            ).toHaveLength(2);
            expectOwnIds();
            // With it: the server's refusal per field
            await each((form) => {
                form.querySelector('textarea')!.value = 'token';
                submit(form);
            });
            await vi.waitFor(() =>
                expect(
                    document.querySelectorAll('.cf-error-summary a'),
                ).toHaveLength(6),
            );
            expect(
                document.querySelectorAll('[id$="note-error"]'),
            ).toHaveLength(2);
            expectOwnIds();
        },
    );
});
