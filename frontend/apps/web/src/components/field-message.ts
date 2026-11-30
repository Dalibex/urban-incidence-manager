/**
 * The message a form keeps under a field while it is being typed in: the one already shown while it
 * still applies, and none once it does not, whether the value is now right or wrong in another way.
 * A new message waits for the field to be left or the form to be sent, as `TextField` does.
 */
export function messageWhileTyping(shown: string | undefined, now: string | undefined) {
  return shown !== undefined && now === shown ? shown : undefined;
}
