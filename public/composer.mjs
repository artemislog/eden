export function composerKeydown(event, input, send) {
  if (event.key !== 'Enter' || event.isComposing || event.keyCode === 229) return;
  event.preventDefault();
  if (event.ctrlKey || event.metaKey || event.shiftKey) {
    if (input.value.length - (input.selectionEnd - input.selectionStart) >= input.maxLength) return;
    input.setRangeText('\n', input.selectionStart, input.selectionEnd, 'end');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  } else send(event);
}
