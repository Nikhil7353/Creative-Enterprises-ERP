import { Construction } from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import { PageHeader } from '../../components/ui';
import { DEPARTMENT_MODULES } from '../../config/rbac';

/** Placeholder for department modules whose screens aren't built yet. */
export function DepartmentComingSoonPage() {
  const { dept = '' } = useParams();
  const module = DEPARTMENT_MODULES.find((m) => m.slug === dept);
  const name = module?.label || 'This module';

  return (
    <div>
      <PageHeader title={name} subtitle={module?.summary} icon={module?.icon || Construction} />
      <div className="card dept-soon">
        <Construction size={28} color="#c2410c" aria-hidden="true" />
        <h2>{name} screens are coming next</h2>
        <p>
          The backend for this department already exists. Its screens will appear here, and the department's staff will see
          them when they sign in.
        </p>
        {module?.features && (
          <ul>
            {module.features.map((f) => (
              <li key={f}>{f}</li>
            ))}
          </ul>
        )}
        <Link to="/admin/overview" className="btn btn-secondary">
          Back to overview
        </Link>
      </div>
    </div>
  );
}
