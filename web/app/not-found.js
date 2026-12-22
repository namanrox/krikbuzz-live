import Link from 'next/link';

export default function NotFound() {
  return (
    <main id="main" className="container narrow">
      <div className="card">
        <h1>Page not found</h1>
        <p className="muted">That page went for a duck.</p>
        <Link className="btn btn-primary" href="/">
          Back to matches
        </Link>
      </div>
    </main>
  );
}
