import { FilePlus, Sparkles, ArrowRight } from 'lucide-react';
import { cn } from '@/lib/utils';

interface EmptyStateProps {
  icon?: React.ReactNode;
  title: string;
  description: string;
  action?: {
    label: string;
    onClick: () => void;
    variant?: 'primary' | 'secondary';
    disabled?: boolean;
  };
  className?: string;
}

export function EmptyState({ icon, title, description, action, className }: EmptyStateProps) {
  return (
    <div
      className={cn('flex flex-col items-center justify-center py-20 text-center', className)}
      role="status"
      aria-live="polite"
    >
      {icon && (
        <div
          className="w-24 h-24 mb-6 flex items-center justify-center rounded-2xl bg-accent/30"
          aria-hidden="true"
        >
          {icon}
        </div>
      )}
      <h3 className="text-[16px] font-semibold text-foreground mb-2">{title}</h3>
      <p className="text-[14px] text-muted-foreground max-w-sm mb-6 leading-relaxed">
        {description}
      </p>
      {action && (
        <button
          type="button"
          onClick={action.onClick}
          disabled={action.disabled}
          aria-disabled={action.disabled}
          className={cn(
            'flex items-center gap-2 px-5 py-2.5 rounded-md text-[13px] font-medium t-theme',
            action.variant === 'primary'
              ? 'bg-action text-white hover:bg-action-hover shadow-sm'
              : 'border border-border bg-card text-foreground hover:bg-secondary',
            action.disabled && 'opacity-60 cursor-wait'
          )}
        >
          {action.label}
          <ArrowRight className="w-4 h-4" />
        </button>
      )}
    </div>
  );
}

interface EmptyStateVariantProps {
  onCreateCanvas?: () => void;
  className?: string;
  isCreating?: boolean;
}

export function EmptyFilesState({ onCreateCanvas, className, isCreating }: EmptyStateVariantProps) {
  return (
    <EmptyState
      icon={<FilePlus className="w-10 h-10 text-tool-active-text" />}
      title="No canvases yet"
      description="Start by creating your first canvas. Your work will appear here as you build your collection."
      action={{
        label: isCreating ? 'Creating…' : 'Create your first canvas',
        onClick: onCreateCanvas || (() => {}),
        variant: 'primary',
        disabled: isCreating,
      }}
      className={className}
    />
  );
}

export function EmptySearchState({ onCreateCanvas, className }: EmptyStateVariantProps) {
  return (
    <EmptyState
      icon={<Sparkles className="w-10 h-10 text-muted-foreground" />}
      title="No results found"
      description="Try adjusting your search terms or create a new canvas to get started."
      action={{
        label: 'Create new canvas',
        onClick: onCreateCanvas || (() => {}),
        variant: 'secondary',
      }}
      className={className}
    />
  );
}
