import { useEffect, useState, type FormEvent } from 'react';
import { addDoc, collection } from 'firebase/firestore';
import { db } from '../firebase';

const EMAIL = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;

export function Waitlist() {
  const [email, setEmail] = useState('');
  const [status, setStatus] = useState<'idle' | 'saving' | 'done' | 'error'>('idle');
  const [message, setMessage] = useState('');

  useEffect(() => {
    const previous = document.title;
    document.title = 'Site Fit waitlist | The Physical Layer';
    return () => {
      document.title = previous;
    };
  }, []);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const cleaned = email.trim().toLowerCase();
    if (!EMAIL.test(cleaned)) {
      setStatus('error');
      setMessage('Enter a valid email address.');
      return;
    }
    setStatus('saving');
    setMessage('');
    try {
      await addDoc(collection(db, 'waitlist'), {
        email: cleaned,
        createdAt: new Date().toISOString(),
        source: '/waitlist',
      });
      setStatus('done');
    } catch (error) {
      console.error('Waitlist save failed', error);
      setStatus('error');
      setMessage('We could not save that email. Try again, or write to Research@aiphysicallayer.net.');
    }
  };

  return (
    <article className="min-h-screen bg-[#0f1a24] text-slate-200 pt-28 pb-24 px-6">
      <div className="max-w-xl mx-auto">
        <h1 className="text-4xl font-bold text-white tracking-tight mb-4">Get notified when the Site Fit tool launches</h1>
        <p className="leading-relaxed text-slate-300 mb-8">Email only. No payment.</p>
        {status === 'done' ? (
          <p className="border border-white/15 p-6 text-white">Thanks. We'll email this address when the Site Fit tool launches.</p>
        ) : (
          <form onSubmit={submit} className="space-y-4">
            <label className="block">
              <span className="block text-sm font-bold mb-2">Email</span>
              <input
                type="email"
                name="email"
                required
                autoComplete="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                className="w-full min-h-11 px-4 py-3 bg-[#1a2633] border border-white/20 text-white focus:outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-white"
              />
            </label>
            {status === 'error' && <p className="text-sm text-red-200" role="alert">{message}</p>}
            <button
              type="submit"
              disabled={status === 'saving'}
              className="inline-flex items-center justify-center min-h-11 px-5 bg-white text-black text-sm font-bold disabled:opacity-50"
            >
              {status === 'saving' ? 'Saving…' : 'Notify me'}
            </button>
          </form>
        )}
      </div>
    </article>
  );
}
