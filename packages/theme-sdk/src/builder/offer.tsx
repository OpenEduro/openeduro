import { withClasses } from '@openeduro/page-document/styles/classes';
import { plainText } from '@openeduro/page-document/content';

/**
 * What the blocks of a sales page show of a course or a product (ADR 0043). The app reads it each time the page is
 * shown and writes it out in the page's language, so no price is ever stored in a page and the blocks know no shop.
 */
export interface OfferView {
  title: string;
  /** Null while it is not sold. */
  price: string | null;
  /** The price before a reduction, with its name for screen readers. */
  before: { label: string; price: string } | null;
  /** How long the promo and the access last, installments. */
  notes: string[];
  /** The way into the cart; null while it is not sold. */
  action: { label: string; href: string } | null;
  /** Said instead of the button while it is not sold. */
  closed: string | null;
  /** A course's modules, or what a bundle holds. */
  program: {
    title: string;
    description: string | null;
    lessons: { title: string; notes: string[] }[];
  }[];
}

/** Views by `course:<id>` or `product:<id>`; the page's own item is under the empty name. */
export type OfferViews = Readonly<Record<string, OfferView>>;

export const offerOf = (offers: OfferViews | undefined, item: unknown): OfferView | undefined => {
  const name = plainText(item);
  return offers && Object.hasOwn(offers, name) ? offers[name] : undefined;
};

interface BlockProps {
  id: string;
  classes: string[] | undefined;
  /** Said in the editor where the page shows nothing. */
  missing: string | undefined;
}

function Missing({ id, missing }: BlockProps) {
  return missing === undefined ? null : (
    <div className="oe-offer-missing" data-oe-id={id}>
      {missing}
    </div>
  );
}

/** "Cena i zakup": the item's name, price and button. Its id is an address on the page, for a button that leads to it. */
export function OfferBlock({
  offer,
  label,
  ...block
}: BlockProps & { offer: OfferView | undefined; label: unknown }) {
  if (!offer) return <Missing {...block} />;
  const { id, classes } = block;
  const titleId = `${id}-title`;
  return (
    <div
      id={id}
      className={withClasses('oe-offer', classes)}
      data-oe-id={id}
      role="group"
      aria-labelledby={titleId}
    >
      <p id={titleId} className="oe-offer-title">
        {offer.title}
      </p>
      {offer.price === null ? null : (
        <p className="oe-offer-price">
          <strong>{offer.price}</strong>
          {offer.before ? (
            <span className="oe-offer-before">
              <span className="oe-visually-hidden">{offer.before.label} </span>
              <s>{offer.before.price}</s>
            </span>
          ) : null}
        </p>
      )}
      {offer.closed === null ? null : <p className="oe-offer-closed">{offer.closed}</p>}
      {offer.action ? (
        <p className="oe-button-row">
          <a className="oe-button" href={offer.action.href} aria-describedby={titleId}>
            {plainText(label).trim() || offer.action.label}
          </a>
        </p>
      ) : null}
      {offer.notes.map((note, index) => (
        <p key={index} className="oe-offer-note">
          {note}
        </p>
      ))}
    </div>
  );
}

/** "Program": the modules and lessons of the page's course, or the contents of its bundle. */
export function ProgramBlock({ offer, ...block }: BlockProps & { offer: OfferView | undefined }) {
  if (!offer || offer.program.length === 0) return <Missing {...block} />;
  const { id, classes } = block;
  return (
    <ol id={id} className={withClasses('oe-program', classes)} data-oe-id={id}>
      {offer.program.map((module, index) => (
        <li key={index} className="oe-program-module">
          <h3 className="oe-program-title">{module.title}</h3>
          {module.description ? <p>{module.description}</p> : null}
          {module.lessons.length > 0 ? (
            <ul className="oe-program-lessons">
              {module.lessons.map((lesson, place) => (
                <li key={place}>
                  {lesson.title}
                  {lesson.notes.map((note, position) => (
                    <span key={position} className="oe-program-note">
                      {note}
                    </span>
                  ))}
                </li>
              ))}
            </ul>
          ) : null}
        </li>
      ))}
    </ol>
  );
}
