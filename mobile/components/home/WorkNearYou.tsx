import { router } from 'expo-router';
import { Button } from '@/components/Button';
import { HomeRow, Panel } from '@/components/home/HomePanel';
import { shortDay } from '@/components/home/WaitingOnYou';
import { PersonFace } from '@/components/PersonFace';
import { SectionHeading } from '@/components/SectionHeading';
import { useJobs } from '@/src/hooks';
import { budgetLabel, distanceLabel, type JobPost } from '@/src/api';
import { goToTab } from '@/src/lib/navigation';

/** Two jobs you could take, for a day with nothing on it. Nearest first. */
export function WorkNearYou() {
  const { jobs } = useJobs();
  const open = jobs.filter((job) => job.status === 'open' && !job.isMine && job.myApplications.length === 0).slice(0, 2);
  if (open.length === 0) return null;
  const near = open.some((job) => job.distanceKm !== null);

  return (
    <Panel>
      <SectionHeading
        className="px-5"
        action={{ label: 'All jobs', onPress: () => goToTab('/(app)/(tabs)/jobs') }}
      >
        {near ? 'Work near you' : 'Work you could take'}
      </SectionHeading>
      {open.map((job, i) => (
        <JobRow key={job.id} job={job} divided={i > 0} />
      ))}
    </Panel>
  );
}

function JobRow({ job, divided }: { job: JobPost; divided: boolean }) {
  // The role and your message are chosen there, so Apply opens the job.
  const open = () => router.push(`/jobs/${job.slug}`);
  return (
    <HomeRow
      divided={divided}
      lead={<PersonFace name={job.postedBy.displayName} url={job.postedBy.avatarUrl} size={46} />}
      title={job.title}
      // The place last: on a small phone it is the part that can be cut.
      sub={[job.eventDate && shortDay(job.eventDate), budgetLabel(job.budgetMin, job.budgetMax), whereabouts(job)]
        .filter(Boolean)
        .join(' · ')}
      onPress={open}
      end={<Button size="sm" label="Apply" accessibilityLabel={`Apply for ${job.title}`} onPress={open} />}
    />
  );
}

/** "Mandaue, 6 km". Past 50 km the label is "near Mandaue", which says it twice. */
function whereabouts(job: JobPost): string | null {
  const distance = distanceLabel(job.distanceKm, job.location);
  return (
    [job.location, distance?.startsWith('near ') && job.location ? null : distance?.replace(/ away$/, '')]
      .filter(Boolean)
      .join(', ') || null
  );
}
