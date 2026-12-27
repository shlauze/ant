import promise from './assets/ant/metal/promise.svg'
import focus from './assets/ant/metal/focus.svg'
import victory from './assets/ant/metal/victory.svg'

const artwork = { promise, focus, victory }

/** Large decorative artwork only; actions always retain their visible labels. */
export function AntArt({ name }: { name: keyof typeof artwork }) {
  return <img className="antArt" src={artwork[name]} width={96} height={96} alt="" aria-hidden="true" />
}
