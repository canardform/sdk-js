import {
    createContext,
    createElement as h,
    useContext,
    useEffect,
    useState,
    useSyncExternalStore,
} from 'react';
import type { ReactNode } from 'react';
import { createFormController } from './controller.js';
import type { ControllerOptions } from './controller.js';
import { claimIdPrefix, releaseIdPrefix } from './ids.js';
import { CLASSES, defaultMessages, fieldControl, fieldHint } from './index.js';
import type { PublicField } from './index.js';

/**
 * A Canard Form form in React, with no imposed rendering: you write your fields, the hook handles
 * submission, per-field errors and display conditions. Works with server-side rendering (Next.js): nothing
 * is fetched before mount, or pass a `definition` fetched on the server with getForm().
 */
export function useCanardForm(formId: string, options: ControllerOptions = {}) {
    const [controller] = useState(() => createFormController(formId, options));
    const state = useSyncExternalStore(
        controller.subscribe,
        controller.getState,
        controller.getState,
    );

    // cf- on the server and at hydration, then cf-2-, cf-3-… once mounted if other forms are on the page
    const [idPrefix, setIdPrefix] = useState('cf-');

    useEffect(() => {
        void controller.load().catch(() => undefined);
    }, [controller]);
    useEffect(() => {
        const prefix = claimIdPrefix();
        // eslint-disable-next-line react-hooks/set-state-in-effect -- the page is only known once mounted
        setIdPrefix(prefix);
        return () => releaseIdPrefix(prefix);
    }, []);

    return {
        ...state,
        /** Replaces `cf-` in the ids of this form, unique on the page: give it to <FieldInput idPrefix>. */
        idPrefix,
        // Anti-robot check to place inside the form: <div ref={form.captchaRef} />
        captchaRef: controller.captchaRef,
        isVisible: (key: string) => state.visible?.has(key) ?? true,
        handleChange: (event: { currentTarget: EventTarget | null }) =>
            controller.handleChange(event),
        handleSubmit: (event: {
            preventDefault(): void;
            currentTarget: EventTarget | null;
        }) => controller.handleSubmit(event),
        submit: controller.submit,
        // Steps: form.steps, form.step; next(element of the step) checks its fields before moving on
        next: controller.next,
        previous: controller.previous,
        showField: controller.showField,
        isStep: (key: string) => state.steps[state.step]?.key === key,
        reset: controller.reset,
    };
}

// Id prefix of the CanardForm around, for the FieldInput of a renderField
const IdPrefix = createContext('cf-');

/**
 * A field's control (input, textarea, select, choices), without label: reusable in custom rendering. With
 * `error`, it is marked invalid and described by `cf-<key>-error` (give that id to your message). Inside
 * <CanardForm> it takes the form's id prefix; with your own HTML, pass `idPrefix={form.idPrefix}`.
 */
export function FieldInput({
    field,
    error,
    idPrefix,
}: {
    field: PublicField;
    error?: string | null;
    idPrefix?: string;
}): ReactNode {
    const inherited = useContext(IdPrefix);
    const control = fieldControl(field, error, idPrefix ?? inherited);
    // React spells it autoComplete (lowercase works but warns in every visitor's console in development)
    const { value, autocomplete: autoComplete, ...rest } = control.attrs;
    const attrs: typeof rest = { ...rest, autoComplete };

    if (control.tag === 'select') {
        return h(
            'select',
            { ...attrs, defaultValue: '' },
            h('option', { value: '' }, ''),
            ...(field.options ?? []).map((option) =>
                h(
                    'option',
                    { key: option.value, value: option.value },
                    option.label,
                ),
            ),
        );
    }

    if (control.tag === 'choices') {
        return h(
            'div',
            attrs,
            ...control.choices.map((choice) =>
                h(
                    'label',
                    { key: choice.value },
                    h('input', {
                        type: choice.type,
                        name: choice.name,
                        value: choice.value,
                        required: choice.required,
                    }),
                    ` ${choice.label}`,
                ),
            ),
        );
    }

    return h(
        control.tag,
        value === undefined ? attrs : { ...attrs, defaultValue: value },
    );
}

export type CanardFormProps = ControllerOptions & {
    formId: string;
    /** Your CSS classes (defaults: cf-form, cf-title, cf-field, cf-error, cf-success, cf-closed, cf-submit). */
    classes?: Partial<typeof CLASSES>;
    /** Shows the form's title (`definition.title`) as its first element and names the form with it. */
    showTitle?: boolean;
    /** Heading level of the title, to fit the page's heading order (default h2). */
    titleTag?: 'h1' | 'h2' | 'h3';
    /**
     * Replaces a field's rendering: receives the field, its error and the default rendering; returning
     * `undefined` keeps the default rendering. <FieldInput field={field} /> gives the control alone.
     */
    renderField?: (props: {
        field: PublicField;
        error?: string;
        children: ReactNode;
        /** The field's id (`cf-<key>`, `cf-2-<key>` in a second form): `${id}-error` for your message. */
        id: string;
    }) => ReactNode;
    /** After a successful submission (otherwise the form's thank-you message is shown). */
    onSubmitted?: (submissionId: string) => void;
    /** Shown while the fields are loading. */
    loading?: ReactNode;
    messages?: Partial<
        Record<
            | 'submit'
            | 'success'
            | 'closed'
            | 'unavailable'
            | 'next'
            | 'previous',
            string
        >
    >;
};

/**
 * The published form, built automatically: fields, display conditions, anti-robot check, errors and
 * thank-you message. Everything is configured through props; to write all the HTML yourself, see useCanardForm.
 */
export function CanardForm({
    formId,
    classes,
    showTitle = false,
    titleTag = 'h2',
    renderField,
    onSubmitted,
    loading = null,
    messages,
    ...options
}: CanardFormProps): ReactNode {
    const form = useCanardForm(formId, options);
    const css = { ...CLASSES, ...classes };
    const ids = form.idPrefix;
    const definition = form.definition;
    const ui = defaultMessages(definition?.locale ?? options.lang);
    const title = showTitle ? definition?.title : undefined;
    const [element, setElement] = useState<HTMLFormElement | null>(null);
    const [success, setSuccess] = useState<HTMLElement | null>(null);
    // Element to focus once rendered: the title of the new step, or a field reached from the error summary
    const [focus, setFocus] = useState<{ selector: string } | null>(null);

    useEffect(() => {
        if (focus) element?.querySelector<HTMLElement>(focus.selector)?.focus();
    }, [element, focus]);
    // The thank-you message is read out as soon as it replaces the form
    useEffect(() => success?.focus(), [success]);
    // After a refusal: the error summary, or the only invalid field (first choice of a group)
    useEffect(() => {
        if (form.status !== 'error') return;
        const target = element?.querySelector<HTMLElement>(
            '.cf-error-summary, [aria-invalid="true"]',
        );
        (target?.querySelector('input') ?? target)?.focus();
    }, [element, form.status, form.errors]);

    if (!definition)
        return form.unavailable
            ? h(
                  'p',
                  { className: css.unavailable, role: 'alert' },
                  messages?.unavailable ?? ui.unavailable,
              )
            : loading;
    if (!definition.open)
        return h(
            'p',
            { className: css.closed, lang: definition.locale },
            definition.closed_message ?? messages?.closed ?? ui.closed,
        );
    if (form.status === 'sent' && !onSubmitted) {
        return h(
            'p',
            {
                ref: setSuccess,
                className: css.success,
                role: 'status',
                tabIndex: -1,
                lang: definition.locale,
            },
            definition.success_message ?? messages?.success ?? ui.success,
        );
    }

    const field = (item: PublicField) => {
        const error = form.errors[item.key];
        const id = `${ids}${item.key}`;
        // A group of choices is named by aria-labelledby: a <label for> would point to no control
        const group = item.type === 'radio' || item.type === 'checkboxes';
        const hint = fieldHint(item, definition.locale);
        const children = h(
            'div',
            { key: item.key, className: css.field, 'data-key': item.key },
            h(
                group ? 'span' : 'label',
                { id: `${id}-label`, htmlFor: group ? undefined : id },
                item.label,
                item.required ? ' ' : null,
                item.required
                    ? h(
                          'span',
                          { className: 'cf-required', 'aria-hidden': true },
                          '*',
                      )
                    : null,
            ),
            h(FieldInput, { field: item, error }),
            item.help ? h('small', { id: `${id}-help` }, item.help) : null,
            hint
                ? h('small', { id: `${id}-hint`, className: 'cf-hint' }, hint)
                : null,
            error
                ? h('p', { id: `${id}-error`, className: css.error }, error)
                : null,
        );

        return renderField?.({ field: item, error, children, id }) ?? children;
    };
    // All steps stay in the form (their answers are sent on submission), only one is visible
    const multiStep = form.steps.length > 1;
    const last = form.step >= form.steps.length - 1;
    const stepTitle = 'section:not([hidden]) > .cf-step-title';
    const sections = form.steps.map((step, index) =>
        h(
            'section',
            {
                key: step.key,
                className: 'cf-step',
                'data-step': step.key,
                hidden: index !== form.step,
                'aria-labelledby': multiStep
                    ? `${ids}step-${step.key}`
                    : undefined,
            },
            // Named by its title, with "Step x of y", focused when moving between steps
            multiStep
                ? h(
                      'h2',
                      {
                          id: `${ids}step-${step.key}`,
                          className: 'cf-step-title',
                          tabIndex: -1,
                      },
                      h(
                          'span',
                          { className: 'cf-progress' },
                          ui.progress(index + 1, form.steps.length),
                      ),
                      step.title ? ' ' : null,
                      step.title
                          ? h('span', { className: 'cf-step-name' }, step.title)
                          : null,
                  )
                : null,
            ...step.fields
                .filter((item) => form.isVisible(item.key))
                .map(field),
        ),
    );
    const invalid = form.steps
        .flatMap((step) => step.fields)
        .filter((item) => form.isVisible(item.key) && item.key in form.errors);
    const next = (from: EventTarget | null) => {
        if (form.next(from)) setFocus({ selector: stepTitle });
    };

    const body = h(
        'form',
        {
            ref: setElement,
            className: css.form,
            lang: definition.locale,
            'aria-labelledby': title ? `${ids}form-title` : undefined,
            onChange: form.handleChange,
            onSubmit: async (event: {
                preventDefault(): void;
                currentTarget: EventTarget | null;
            }) => {
                // Enter on an intermediate step: move on instead of sending
                if (!last) {
                    event.preventDefault();
                    next(event.currentTarget);
                    return;
                }
                const id = await form.handleSubmit(event);
                if (id) onSubmitted?.(id);
            },
        },
        title
            ? h(
                  titleTag,
                  { id: `${ids}form-title`, className: css.title },
                  title,
              )
            : null,
        invalid.length > 1
            ? h(
                  'div',
                  { className: 'cf-error-summary', tabIndex: -1 },
                  h('p', null, ui.errors(invalid.length)),
                  h(
                      'ul',
                      null,
                      ...invalid.map((item) =>
                          h(
                              'li',
                              { key: item.key },
                              h(
                                  'a',
                                  {
                                      href: `#${ids}${item.key}`,
                                      onClick: (event: {
                                          preventDefault(): void;
                                      }) => {
                                          event.preventDefault();
                                          setFocus({
                                              selector: `[data-key="${item.key}"] :is(input, select, textarea)`,
                                          });
                                          form.showField(item.key);
                                      },
                                  },
                                  ui.errorItem(
                                      item.label,
                                      form.errors[item.key],
                                  ),
                              ),
                          ),
                      ),
                  ),
              )
            : null,
        definition.fields.some((item) => item.required)
            ? h('p', { className: 'cf-required-notice' }, ui.required)
            : null,
        ...sections,
        form.captchaError
            ? h(
                  'p',
                  {
                      id: `${ids}captcha-error`,
                      className: css.error,
                      role: 'alert',
                  },
                  form.captchaError,
              )
            : null,
        definition.hcaptcha
            ? h('div', {
                  ref: form.captchaRef,
                  className: 'cf-captcha',
                  hidden: !last,
                  'aria-describedby': form.captchaError
                      ? `${ids}captcha-error`
                      : undefined,
              })
            : null,
        form.error
            ? h('p', { className: css.error, role: 'alert' }, form.error)
            : null,
        multiStep && form.step > 0
            ? h(
                  'button',
                  {
                      type: 'button',
                      className: 'cf-previous',
                      onClick: () => {
                          setFocus({ selector: stepTitle });
                          form.previous();
                      },
                  },
                  messages?.previous ?? ui.previous,
              )
            : null,
        last
            ? h(
                  'button',
                  {
                      type: 'submit',
                      className: css.submit,
                      disabled: form.status === 'sending',
                  },
                  definition.submit_label ?? messages?.submit ?? ui.submit,
              )
            : h(
                  'button',
                  {
                      type: 'button',
                      className: 'cf-next',
                      onClick: (event: { currentTarget: EventTarget | null }) =>
                          next(event.currentTarget),
                  },
                  messages?.next ?? ui.next,
              ),
    );
    // The FieldInput of a renderField take this form's ids
    return h(IdPrefix.Provider, { value: ids }, body);
}
