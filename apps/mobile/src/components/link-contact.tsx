import { useEffect, useState } from 'react';
import { PeopleSheet } from '@/components/people-sheet';
import { toError } from '@/lib/errors';
import { linkEntryToPerson, listPeople, type Person } from '@/lib/people';

/**
 * Decision 0063 (IOU-1): "Link to a contact" for one entry. Picking someone,
 * or adding them from the phone's contacts, saves the entry's payee on that
 * person, so their payments are recognised and "Paid me back" knows who.
 */
export function LinkContactSheet(props: { transactionId: string | null; onClose: () => void; onError: (message: string) => void }) {
  const { transactionId, onClose, onError } = props;
  const [people, setPeople] = useState<Person[]>([]);
  const reload = () => listPeople().then(setPeople);
  useEffect(() => {
    if (transactionId) void reload();
  }, [transactionId]);
  const link = (personId: string) => {
    if (!transactionId) return;
    onClose();
    linkEntryToPerson(personId, transactionId).catch((e) => onError(toError(e).message));
  };
  return (
    <PeopleSheet
      visible={transactionId !== null}
      onClose={onClose}
      people={people}
      recent={new Map()}
      selected={[]}
      onToggle={link}
      onCreated={(id) => void reload().then(() => link(id))}
    />
  );
}
