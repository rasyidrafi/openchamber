export function leadVoiceTask(task: string, token: string): string {
  const clean = task.replace(/\[openchamber-voice-task:[^\]\r\n]*\]/gi, '').trim();
  return `${clean}\n\n[openchamber-voice-task:${token}]\nWhen task ${token} is fully finished, call lead.publish({messageId:"${token}"}) as last tool, then give the final answer. Do not publish progress.`;
}

export function visibleLeadVoiceTask(text: string): string {
  return text.replace(/\n\n\[openchamber-voice-task:([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})\]\nWhen task \1 is fully finished, call lead\.publish\(\{messageId:"\1"\}\) as last tool, then give the final answer\. Do not publish progress\.$/i, '');
}
