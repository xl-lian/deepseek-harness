// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render } from '@testing-library/react'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { IconClockOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type { ChatNode } from '../src/client/contract/chat-nodes.ts'
import { TurnTriggerNodeView } from '../src/client/chat/TurnTriggerNodeView.tsx'
import { turnTriggerDetails } from '../src/client/chat/turn-trigger.ts'
import { contextForm, contextProducer } from '../src/client/conversation-nodes/event-projection.ts'
import { en, zh } from '../src/client/locale.ts'

afterEach(cleanup)

function trigger(source: unknown): ChatNode<'turn-trigger'> {
  return {
    key: 'input-message:notice', kind: 'turn-trigger', id: 'notice', target: 'chat',
    anchorSeq: 4, location: { kind: 'unresolved' }, visibility: 'visible',
    data: {
      kind: 'context', seq: 4, time: 1_700_000_000_000,
      content: [{ type: 'text', text: 'Recorded notification\nwith its original body.' }],
      source, form: contextForm(source), producer: contextProducer(source),
    },
  }
}

describe('Turn trigger notices', () => {
  it.each([
    [{ kind: 'schedule' }, 'schedule', 'Automation task'],
    [{ kind: 'tool-jobs' }, 'job', 'Background task updated'],
    [{ kind: 'cordis-host-runner' }, 'plugin', 'Plugin status updated'],
    [{ kind: 'goal' }, 'goal', 'Continuing goal'],
    [{ kind: 'goal', goalId: 'g', revision: 1, round: 0 }, 'goal', 'Continuing goal'],
    [{ kind: 'agent-message' }, 'agent', 'Task message received'],
    [{ kind: 'team-message' }, 'team', 'Team message received'],
    [{ kind: 'subagent-settled' }, 'subagent', 'Subtask status updated'],
    [{ kind: 'webhook', provider: 'github' }, 'github', 'GitHub event received'],
    [{ kind: 'webhook', provider: 'custom' }, 'webhook', 'External event received'],
    [{ kind: 'custom-extension' }, 'request', 'Execution requested'],
  ] as const)('presents the recorded %j source', (source, icon, title) => {
    const node = trigger(source)
    const details = turnTriggerDetails(node.data)
    expect(details).toEqual({
      title: `message.trigger.${icon}`,
      explanation: icon === 'goal' ? 'message.trigger.goal.explanation' : 'message.trigger.explanation',
      icon,
      kind: source.kind,
    })
    const t = makeTranslate(en)
    const view = render(<TurnTriggerNodeView node={node} t={t} />)
    expect(view.getByRole('button').textContent).toContain(title)
    expect(view.getByRole('button').querySelector('svg')).not.toBeNull()
    expect(view.container.querySelector('time')?.dateTime).toBe('2023-11-14T22:13:20.000Z')
  })

  it.each([
    [en, 'Task message received'],
    [zh, '收到任务消息'],
  ])('presents Team relays as Agent messages while retaining the sender name', (locale, title) => {
    const node = trigger({ kind: 'agent-message', form: 'relay', senderSessionId: 'sender' })
    node.data.content = [{ type: 'text', text: 'Team message from reviewer-2:' }, { type: 'text', text: 'Ready.' }]
    expect(turnTriggerDetails(node.data)).toEqual({
      title: 'message.trigger.agent', explanation: 'message.trigger.explanation', icon: 'agent', kind: 'agent-message',
    })
    const view = render(<TurnTriggerNodeView node={node} t={makeTranslate(locale)} />)
    expect(view.getByRole('button').textContent).toContain(title)
    fireEvent.click(view.getByRole('button'))
    expect(view.container.querySelector('[data-context-text]')?.textContent).toContain('Team message from reviewer-2:')
  })

  it.each([
    { locale: en, title: 'Automation task' },
    { locale: zh, title: '自动化任务' },
  ])('uses the automation task label $title and shared clock', ({ locale, title }) => {
    const node = trigger({ kind: 'schedule' })
    const view = render(<TurnTriggerNodeView node={node} t={makeTranslate(locale)} />)
    expect(view.getByRole('button').textContent).toContain(title)
    const reference = render(<IconClockOutlineRegular size={14} />)
    expect(view.getByRole('button').querySelector('svg')?.outerHTML)
      .toBe(reference.container.querySelector('svg')?.outerHTML)
    expect(node.data.source).toEqual({ kind: 'schedule' })
  })

  it.each([
    { locale: en, title: 'Goal round 3', explanation: 'The goal continued automatically for another round.' },
    { locale: zh, title: '目标第 3 轮', explanation: '目标自动继续了一轮。' },
  ])('numbers a recorded goal round as $title and explains the automatic continuation', ({ locale, title, explanation }) => {
    const node = trigger({ kind: 'goal', goalId: 'g', revision: 2, round: 3 })
    expect(turnTriggerDetails(node.data)).toEqual({
      title: 'message.trigger.goal.round',
      params: { round: 3 },
      explanation: 'message.trigger.goal.explanation',
      icon: 'goal',
      kind: 'goal',
    })
    const view = render(<TurnTriggerNodeView node={node} t={makeTranslate(locale)} />)
    expect(view.container.querySelector('[data-turn-trigger]')?.getAttribute('data-trigger-kind')).toBe('goal')
    expect(view.getByRole('button').textContent).toContain(title)
    fireEvent.click(view.getByRole('button'))
    expect(view.container.textContent).toContain(explanation)
  })

  it.each([
    { locale: en, generic: 'Execution requested' },
    { locale: zh, generic: '收到执行请求' },
  ])('titles a plugin notice with its recorded summary instead of $generic', ({ locale, generic }) => {
    const node = trigger({ kind: 'custom-extension', form: 'notice', summary: 'Deployment approved' })
    expect(turnTriggerDetails(node.data)).toEqual({
      title: 'message.trigger.request',
      summary: 'Deployment approved',
      explanation: 'message.trigger.explanation',
      icon: 'request',
      kind: 'custom-extension',
    })
    const view = render(<TurnTriggerNodeView node={node} t={makeTranslate(locale)} />)
    const title = view.getByRole('button').textContent
    expect(title).toContain('Deployment approved')
    expect(title).not.toContain(generic)
    expect(view.container.querySelector('[data-turn-trigger]')?.getAttribute('data-trigger-kind')).toBe('custom-extension')
  })

  it('keeps the localized title of a listed source kind that also records a notice summary', () => {
    const node = trigger({ kind: 'tool-jobs', form: 'notice', summary: 'Job 3 finished' })
    expect(turnTriggerDetails(node.data)).toEqual({
      title: 'message.trigger.job', explanation: 'message.trigger.explanation', icon: 'job', kind: 'tool-jobs',
    })
    const view = render(<TurnTriggerNodeView node={node} t={makeTranslate(en)} />)
    expect(view.getByRole('button').textContent).toContain('Background task updated')
    expect(view.getByRole('button').textContent).not.toContain('Job 3 finished')
  })

  it.each([
    { kind: 'custom-extension', summary: 'Undeclared form' },
    { kind: 'custom-extension', form: 'relay', summary: 'Another form' },
    { kind: 'custom-extension', form: 'notice', summary: '' },
    { kind: 'custom-extension', form: 'notice', summary: 5 },
    { kind: 'custom-extension', form: 'notice' },
  ])('keeps the generic title when %j records no notice summary', (source) => {
    const node = trigger(source)
    const details = turnTriggerDetails(node.data)
    expect(details).toEqual({
      title: 'message.trigger.request', explanation: 'message.trigger.explanation', icon: 'request', kind: 'custom-extension',
    })
    expect('summary' in details).toBe(false)
    const view = render(<TurnTriggerNodeView node={node} t={makeTranslate(en)} />)
    expect(view.getByRole('button').textContent).toContain('Execution requested')
  })

  it('opens the recorded notice body and closes it independently of the Turn', () => {
    const view = render(<TurnTriggerNodeView node={trigger({ kind: 'schedule' })} t={makeTranslate(en)} />)
    const button = view.getByRole('button')
    expect(button.getAttribute('aria-expanded')).toBe('false')
    expect(view.container.querySelector('[data-context-text]')).toBeNull()
    fireEvent.click(button)
    expect(button.getAttribute('aria-expanded')).toBe('true')
    expect(document.getElementById(button.getAttribute('aria-controls')!)).not.toBeNull()
    expect(view.container.querySelector('[data-context-text]')?.textContent)
      .toBe('Recorded notification\nwith its original body.')
    fireEvent.click(button)
    expect(button.getAttribute('aria-expanded')).toBe('false')
    expect(view.container.querySelector('[data-context-text]')).toBeNull()
  })

  it.each([null, [], 'external-source', {}, { kind: 5 }, { kind: 'webhook', provider: 5 }])(
    'keeps an opaque source %j readable without invented attribution', (source) => {
      const details = turnTriggerDetails(trigger(source).data)
      const webhook = typeof source === 'object' && source !== null && 'kind' in source && source.kind === 'webhook'
      expect(details).toEqual(webhook
        ? { title: 'message.trigger.webhook', explanation: 'message.trigger.explanation', icon: 'webhook', kind: 'webhook' }
        : {
          title: 'message.trigger.request',
          explanation: 'message.trigger.explanation',
          icon: 'request',
          kind: typeof source === 'object' && source !== null && 'kind' in source && typeof source.kind === 'string' ? source.kind : '',
        })
    },
  )
})
