import { useNavigate } from 'react-router-dom';
import { PageContainer } from '../components/layout/PageContainer';
import { PrivacyPolicy } from '../components/account/PrivacyPolicy';

export function Privacy() {
  const navigate = useNavigate();
  return (
    <PageContainer>
      <PrivacyPolicy onBack={() => navigate(-1)} />
    </PageContainer>
  );
}
